package com.ultron.phone

import android.app.Activity
import android.app.DownloadManager
import android.content.Context
import android.media.AudioAttributes
import android.media.AudioFormat
import android.media.AudioTrack
import android.net.Uri
import android.util.Log
import androidx.documentfile.provider.DocumentFile
import com.k2fsa.sherpa.onnx.OfflineTts
import com.k2fsa.sherpa.onnx.OfflineTtsConfig
import com.k2fsa.sherpa.onnx.OfflineTtsKokoroModelConfig
import com.k2fsa.sherpa.onnx.OfflineTtsModelConfig
import com.k2fsa.sherpa.onnx.OfflineTtsVitsModelConfig
import java.io.File
import java.io.IOException
import java.security.MessageDigest
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicLong

data class NeuralVoiceStatus(
    val state: String, // none | loading | waiting | checking | ready | failed
    val done: Double,
    val sizeMb: Int,
    val customReady: Boolean,
    val customName: String,
    val customKind: String,
)

/**
 * On-device neural TTS engine powered by Sherpa-ONNX (Kokoro-82M int8 + custom Piper/VITS .onnx)
 * with pure-Kotlin JARVIS/Ultron DSP and cancellable AudioTrack playback.
 *
 * All downloads are fetched by Android's DownloadManager and SHA-256 verified against pinned
 * revisions before activation (same trust model as Gemma in BrainPlugin.kt).
 */
class NeuralVoiceEngine(private val activity: Activity) {
    private val prefs = activity.getSharedPreferences("neural_voice", Context.MODE_PRIVATE)
    private val downloads = activity.getSystemService(Context.DOWNLOAD_SERVICE) as DownloadManager
    private val work = Executors.newCachedThreadPool()

    private val engineLock = Any()
    private var tts: OfflineTts? = null
    private var loadedKey: String = ""

    private val checking = AtomicBoolean(false)
    private val playToken = AtomicLong(0L)
    @Volatile private var activeTrack: AudioTrack? = null

    private fun kokoroDir(): File? =
        activity.getExternalFilesDir(null)?.let { File(it, "neural_voice/kokoro") }

    private fun partsDir(): File? =
        activity.getExternalFilesDir(null)?.let { File(it, "neural_voice_parts") }

    private fun customDir(): File = File(activity.filesDir, "custom_voice")

    fun isKokoroReady(): Boolean {
        val dir = kokoroDir() ?: return false
        return NeuralVoiceRules.KOKORO_FILES.all { f ->
            val file = File(dir, f.name)
            file.isFile && file.length() == f.size
        }
    }

    fun isCustomReady(): Boolean {
        val dir = customDir()
        if (!dir.isDirectory) return false
        val names = dir.list()?.toList().orEmpty()
        return NeuralVoiceRules.inspectCustomFiles(names) != null
    }

    private fun clearDownloads() {
        for (f in NeuralVoiceRules.KOKORO_FILES) {
            val id = prefs.getLong(prefKey(f.name), -1L)
            if (id >= 0L) downloads.remove(id)
        }
        partsDir()?.deleteRecursively()
    }

    /** Start downloading the 5 pinned Kokoro-82M files via Android DownloadManager. */
    fun startDownload(): String? {
        val ext = activity.getExternalFilesDir(null)
            ?: return "This phone has no storage for the neural voice."
        clearDownloads()
        if (ext.usableSpace < NeuralVoiceRules.REQUIRED_FREE_SPACE) {
            return "The offline voice needs 350 MB of free space. Clear some and try again."
        }
        partsDir()?.mkdirs()
        val edit = prefs.edit().remove(KEY_FAILED)
        for (f in NeuralVoiceRules.KOKORO_FILES) {
            val req = DownloadManager.Request(Uri.parse(NeuralVoiceRules.urlFor(f)))
                .setTitle("Ultron neural voice (${f.name})")
                .setDestinationInExternalFilesDir(activity, "neural_voice_parts", "${f.name}.part")
                .setAllowedOverMetered(true)
            edit.putLong(prefKey(f.name), downloads.enqueue(req))
        }
        edit.commit()
        return null
    }

    /** Poll download progress, kick off SHA-256 verification once complete, and report custom voice state. */
    fun status(): NeuralVoiceStatus {
        val customReady = isCustomReady()
        val customName = if (customReady) prefs.getString(KEY_CUSTOM_NAME, "Custom voice").orEmpty() else ""
        val customKind = if (customReady) prefs.getString(KEY_CUSTOM_KIND, "vits").orEmpty() else ""
        val sizeMb = ((NeuralVoiceRules.TOTAL_SIZE + 524_288L) / 1_048_576L).toInt()

        if (isKokoroReady()) {
            return NeuralVoiceStatus("ready", 1.0, sizeMb, customReady, customName, customKind)
        }
        if (checking.get()) {
            return NeuralVoiceStatus("checking", 1.0, sizeMb, customReady, customName, customKind)
        }

        val ids = NeuralVoiceRules.KOKORO_FILES.map { it to prefs.getLong(prefKey(it.name), -1L) }
        if (ids.any { it.second < 0L }) {
            val state = if (prefs.getBoolean(KEY_FAILED, false)) "failed" else "none"
            return NeuralVoiceStatus(state, 0.0, sizeMb, customReady, customName, customKind)
        }

        var downloaded = 0L
        var anyFailed = false
        var anyWaiting = false
        var allDone = true
        val completedPaths = mutableListOf<Pair<NeuralModelFile, File>>()

        for ((file, id) in ids) {
            downloads.query(DownloadManager.Query().setFilterById(id)).use { q ->
                if (!q.moveToFirst()) {
                    anyFailed = true
                    allDone = false
                    return@use
                }
                val bytes = q.getLong(q.getColumnIndexOrThrow(DownloadManager.COLUMN_BYTES_DOWNLOADED_SO_FAR))
                downloaded += bytes.coerceIn(0L, file.size)
                when (q.getInt(q.getColumnIndexOrThrow(DownloadManager.COLUMN_STATUS))) {
                    DownloadManager.STATUS_SUCCESSFUL -> {
                        val uriStr = q.getString(q.getColumnIndexOrThrow(DownloadManager.COLUMN_LOCAL_URI))
                        val path = uriStr?.let { Uri.parse(it).path }
                        if (path != null) completedPaths.add(file to File(path)) else anyFailed = true
                    }
                    DownloadManager.STATUS_FAILED -> {
                        anyFailed = true
                        allDone = false
                    }
                    DownloadManager.STATUS_PENDING, DownloadManager.STATUS_PAUSED -> {
                        anyWaiting = true
                        allDone = false
                    }
                    else -> allDone = false
                }
            }
        }

        val progress = (downloaded.toDouble() / NeuralVoiceRules.TOTAL_SIZE).coerceIn(0.0, 1.0)
        val state = when {
            anyFailed -> {
                clearDownloads()
                val edit = prefs.edit().putBoolean(KEY_FAILED, true)
                for (f in NeuralVoiceRules.KOKORO_FILES) edit.remove(prefKey(f.name))
                edit.commit()
                "failed"
            }
            allDone && completedPaths.size == NeuralVoiceRules.KOKORO_FILES.size -> {
                verifyAndInstall(completedPaths)
                "checking"
            }
            anyWaiting -> "waiting"
            else -> "loading"
        }
        return NeuralVoiceStatus(state, progress, sizeMb, customReady, customName, customKind)
    }

    private fun verifyAndInstall(files: List<Pair<NeuralModelFile, File>>) {
        if (!checking.compareAndSet(false, true)) return
        work.execute {
            val target = kokoroDir()
            val staging = target?.let { File(it.parentFile, "kokoro_staging") }
            try {
                if (target == null || staging == null) throw IOException("No storage")
                staging.deleteRecursively()
                staging.mkdirs()

                for ((spec, src) in files) {
                    if (!src.isFile || src.length() != spec.size) {
                        throw IOException("Size mismatch for ${spec.name}")
                    }
                    val actual = sha256(src)
                    if (actual != spec.sha256) {
                        throw IOException("SHA-256 mismatch for ${spec.name}")
                    }
                    val dst = File(staging, spec.name)
                    if (!src.renameTo(dst)) {
                        src.copyTo(dst, overwrite = true)
                        src.delete()
                    }
                }
                synchronized(engineLock) {
                    if (loadedKey.startsWith("kokoro:")) {
                        tts?.free()
                        tts = null
                        loadedKey = ""
                    }
                    target.deleteRecursively()
                    if (!staging.renameTo(target)) throw IOException("Could not activate voice pack")
                }
                prefs.edit().remove(KEY_FAILED).commit()
            } catch (e: Exception) {
                Log.w(TAG, "Neural voice verification failed", e)
                staging?.deleteRecursively()
                prefs.edit().putBoolean(KEY_FAILED, true).commit()
            } finally {
                clearDownloads()
                val edit = prefs.edit()
                for (f in NeuralVoiceRules.KOKORO_FILES) edit.remove(prefKey(f.name))
                edit.commit()
                checking.set(false)
            }
        }
    }

    fun deletePack() {
        stopPlayback()
        synchronized(engineLock) {
            if (loadedKey.startsWith("kokoro:")) {
                tts?.free()
                tts = null
                loadedKey = ""
            }
            clearDownloads()
            kokoroDir()?.deleteRecursively()
            val edit = prefs.edit().remove(KEY_FAILED)
            for (f in NeuralVoiceRules.KOKORO_FILES) edit.remove(prefKey(f.name))
            edit.commit()
        }
    }

    /**
     * Copy and validate a user-picked folder (SAF DocumentTree) containing a custom Piper/VITS
     * or Kokoro .onnx voice model + tokens.txt (+ optional lexicon.txt / voices.bin).
     */
    fun importFromTree(treeUri: Uri): Result<Pair<String, String>> {
        val docDir = DocumentFile.fromTreeUri(activity, treeUri)
            ?: return Result.failure(IOException("Could not read the selected folder."))
        val entries = docDir.listFiles().filter { it.isFile && it.name != null }
        val byName = entries.mapNotNull { doc ->
            NeuralVoiceRules.safeFileName(doc.name ?: "")?.let { it to doc }
        }.toMap()
        val layout = NeuralVoiceRules.inspectCustomFiles(byName.keys.toList())
            ?: return Result.failure(
                IOException("Folder needs a .onnx voice model and tokens.txt (plus voices.bin for Kokoro or lexicon.txt for Piper)."),
            )

        val wanted = buildList {
            add(layout.modelFile)
            add(layout.tokensFile)
            layout.voicesFile?.let(::add)
            addAll(layout.lexiconFiles)
        }
        var total = 0L
        for (name in wanted) {
            val size = byName[name]?.length() ?: 0L
            if (size <= 0L) return Result.failure(IOException("File $name is empty or unreadable."))
            total += size
            if (total > NeuralVoiceRules.MAX_CUSTOM_BYTES) {
                return Result.failure(IOException("Custom voice folder is larger than 500 MB."))
            }
        }

        val staging = File(activity.filesDir, "custom_voice_staging")
        return try {
            staging.deleteRecursively()
            staging.mkdirs()
            for (name in wanted) {
                val doc = byName[name]!!
                activity.contentResolver.openInputStream(doc.uri)?.use { input ->
                    File(staging, name).outputStream().use { out -> input.copyTo(out) }
                } ?: throw IOException("Could not read $name")
            }
            // Dry-load the model before activating so a broken .onnx never replaces a working voice.
            val probe = OfflineTts(config = buildCustomConfig(staging, layout))
            probe.free()

            val target = customDir()
            synchronized(engineLock) {
                if (loadedKey == "custom") {
                    tts?.free()
                    tts = null
                    loadedKey = ""
                }
                target.deleteRecursively()
                if (!staging.renameTo(target)) throw IOException("Could not save custom voice.")
            }
            val displayName = docDir.name?.takeIf { it.isNotBlank() }
                ?: layout.modelFile.removeSuffix(".onnx")
            val kindStr = if (layout.kind == CustomVoiceKind.KOKORO) "kokoro" else "vits"
            prefs.edit()
                .putString(KEY_CUSTOM_NAME, displayName)
                .putString(KEY_CUSTOM_KIND, kindStr)
                .commit()
            Result.success(displayName to kindStr)
        } catch (e: Throwable) {
            Log.w(TAG, "Custom voice import failed", e)
            staging.deleteRecursively()
            Result.failure(IOException("That .onnx voice could not be loaded: ${e.message ?: e.javaClass.simpleName}"))
        }
    }

    fun deleteCustom() {
        stopPlayback()
        synchronized(engineLock) {
            if (loadedKey == "custom") {
                tts?.free()
                tts = null
                loadedKey = ""
            }
            customDir().deleteRecursively()
            prefs.edit().remove(KEY_CUSTOM_NAME).remove(KEY_CUSTOM_KIND).commit()
        }
    }

    /** Pre-load the ready neural model on a background thread so the first spoken sentence has low latency. */
    fun warm(lang: String, voiceId: String, preferCustom: Boolean) {
        work.execute {
            try {
                if (preferCustom && isCustomReady()) ensureCustom()
                else if (isKokoroReady()) ensureKokoro(lang, voiceId)
            } catch (e: Throwable) {
                Log.w(TAG, "Neural voice warm failed", e)
            }
        }
    }

    /**
     * Synthesize and play [text] on-device. Returns true if spoken (or cleanly cancelled),
     * false if neural TTS cannot handle this request so the caller can fall back to Android TTS.
     */
    fun speak(
        text: String,
        voiceId: String,
        lang: String,
        male: Boolean,
        rate: Float,
        style: String,
        useCustom: Boolean,
    ): Boolean {
        val clean = text.trim()
        if (clean.isEmpty()) return true
        val token = playToken.incrementAndGet()
        return try {
            val speed = NeuralVoiceRules.effectiveRate(rate, style)
            val generated = synchronized(engineLock) {
                if (playToken.get() != token) return true
                val (engine, sid) = if (useCustom && isCustomReady()) {
                    val e = ensureCustom() ?: return false
                    val maxSid = maxOf(0, e.numSpeakers() - 1)
                    val chosenSid = if (e.numSpeakers() > 1) NeuralVoiceRules.speakerIdFor(voiceId, male).coerceAtMost(maxSid) else 0
                    e to chosenSid
                } else {
                    if (!isKokoroReady() || !NeuralVoiceRules.canUseKokoro(lang)) return false
                    val e = ensureKokoro(lang, voiceId) ?: return false
                    e to NeuralVoiceRules.speakerIdFor(voiceId, male)
                }
                engine.generateWithCallback(clean, sid, speed) { _ ->
                    if (playToken.get() == token) 1 else 0
                }
            }
            if (playToken.get() != token) return true
            if (generated.samples.isEmpty() || generated.sampleRate <= 0) return false

            val processed = UltronVoiceFx.process(generated.samples, generated.sampleRate, style)
            playFloatPcm(processed, generated.sampleRate, token)
            true
        } catch (e: Throwable) {
            Log.w(TAG, "Neural TTS failed, falling back to Android TTS", e)
            false
        }
    }

    /** Play mono float32 PCM samples through a cancellable AudioTrack. */
    fun playFloatPcm(samples: FloatArray, sampleRate: Int, existingToken: Long? = null) {
        if (samples.isEmpty() || sampleRate <= 0) return
        val token = existingToken ?: playToken.incrementAndGet()
        if (playToken.get() != token) return

        val minBuf = AudioTrack.getMinBufferSize(
            sampleRate,
            AudioFormat.CHANNEL_OUT_MONO,
            AudioFormat.ENCODING_PCM_FLOAT,
        ).coerceAtLeast(4096)

        val track = AudioTrack.Builder()
            .setAudioAttributes(
                AudioAttributes.Builder()
                    .setUsage(AudioAttributes.USAGE_ASSISTANT)
                    .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                    .build(),
            )
            .setAudioFormat(
                AudioFormat.Builder()
                    .setEncoding(AudioFormat.ENCODING_PCM_FLOAT)
                    .setSampleRate(sampleRate)
                    .setChannelMask(AudioFormat.CHANNEL_OUT_MONO)
                    .build(),
            )
            .setTransferMode(AudioTrack.MODE_STREAM)
            .setBufferSizeInBytes(minBuf * 2)
            .build()

        activeTrack = track
        try {
            track.play()
            var offset = 0
            val chunk = 1024
            while (offset < samples.size && playToken.get() == token) {
                val count = minOf(chunk, samples.size - offset)
                val written = track.write(samples, offset, count, AudioTrack.WRITE_BLOCKING)
                if (written <= 0) break
                offset += written
            }
            if (playToken.get() == token) {
                // Let the final hardware buffer drain cleanly before releasing.
                val tailMs = ((minBuf.toLong() * 1000L) / (sampleRate * 4L)).coerceIn(30L, 180L)
                Thread.sleep(tailMs)
            }
        } catch (_: InterruptedException) {
            // Cancelled cleanly.
        } catch (e: Throwable) {
            Log.w(TAG, "AudioTrack playback error", e)
        } finally {
            if (activeTrack === track) activeTrack = null
            runCatching { track.pause(); track.flush(); track.stop() }
            runCatching { track.release() }
        }
    }

    fun stopPlayback() {
        playToken.incrementAndGet()
        val track = activeTrack
        activeTrack = null
        if (track != null) {
            runCatching { track.pause(); track.flush(); track.stop() }
        }
    }

    fun release() {
        stopPlayback()
        synchronized(engineLock) {
            tts?.free()
            tts = null
            loadedKey = ""
        }
        work.shutdownNow()
    }

    private fun ensureKokoro(lang: String, voiceId: String): OfflineTts? = synchronized(engineLock) {
        val dir = kokoroDir() ?: return null
        if (!isKokoroReady()) return null
        val lexicons = NeuralVoiceRules.lexiconOrder(lang, voiceId)
        val key = "kokoro:${lexicons.first()}"
        if (loadedKey == key && tts != null) return tts

        tts?.free()
        tts = null
        loadedKey = ""

        val threads = Runtime.getRuntime().availableProcessors().coerceIn(2, 4)
        val config = OfflineTtsConfig(
            model = OfflineTtsModelConfig(
                kokoro = OfflineTtsKokoroModelConfig(
                    model = File(dir, "model.int8.onnx").path,
                    voices = File(dir, "voices.bin").path,
                    tokens = File(dir, "tokens.txt").path,
                    lexicon = lexicons.joinToString(",") { File(dir, it).path },
                ),
                numThreads = threads,
                debug = false,
                provider = "cpu",
            ),
            maxNumSentences = 1,
            silenceScale = 0.15f,
        )
        return OfflineTts(config = config).also {
            tts = it
            loadedKey = key
        }
    }

    private fun ensureCustom(): OfflineTts? = synchronized(engineLock) {
        if (loadedKey == "custom" && tts != null) return tts
        val dir = customDir()
        val layout = NeuralVoiceRules.inspectCustomFiles(dir.list()?.toList().orEmpty()) ?: return null

        tts?.free()
        tts = null
        loadedKey = ""

        return OfflineTts(config = buildCustomConfig(dir, layout)).also {
            tts = it
            loadedKey = "custom"
        }
    }

    private fun buildCustomConfig(dir: File, layout: CustomVoiceLayout): OfflineTtsConfig {
        val threads = Runtime.getRuntime().availableProcessors().coerceIn(2, 4)
        val lexiconPaths = when {
            layout.lexiconFiles.isNotEmpty() -> layout.lexiconFiles.joinToString(",") { File(dir, it).path }
            isKokoroReady() -> {
                val kDir = kokoroDir()!!
                listOf("lexicon-gb-en.txt", "lexicon-us-en.txt").joinToString(",") { File(kDir, it).path }
            }
            else -> ""
        }
        val modelConfig = if (layout.kind == CustomVoiceKind.KOKORO && layout.voicesFile != null) {
            OfflineTtsModelConfig(
                kokoro = OfflineTtsKokoroModelConfig(
                    model = File(dir, layout.modelFile).path,
                    voices = File(dir, layout.voicesFile).path,
                    tokens = File(dir, layout.tokensFile).path,
                    lexicon = lexiconPaths,
                ),
                numThreads = threads,
                provider = "cpu",
            )
        } else {
            OfflineTtsModelConfig(
                vits = OfflineTtsVitsModelConfig(
                    model = File(dir, layout.modelFile).path,
                    tokens = File(dir, layout.tokensFile).path,
                    lexicon = lexiconPaths,
                ),
                numThreads = threads,
                provider = "cpu",
            )
        }
        return OfflineTtsConfig(model = modelConfig, maxNumSentences = 1, silenceScale = 0.15f)
    }

    private fun sha256(file: File): String {
        val digest = MessageDigest.getInstance("SHA-256")
        file.inputStream().use { input ->
            val buf = ByteArray(1 shl 18)
            while (true) {
                val n = input.read(buf)
                if (n < 0) break
                digest.update(buf, 0, n)
            }
        }
        return digest.digest().joinToString("") { "%02x".format(it) }
    }

    private fun prefKey(name: String) = "dl_$name"

    private companion object {
        const val TAG = "UltronVoice"
        const val KEY_FAILED = "failed"
        const val KEY_CUSTOM_NAME = "custom_name"
        const val KEY_CUSTOM_KIND = "custom_kind"
    }
}
