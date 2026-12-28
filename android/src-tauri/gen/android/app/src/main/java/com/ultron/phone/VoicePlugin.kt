package com.ultron.phone

import android.Manifest
import android.app.Activity
import android.content.Intent
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import android.speech.tts.Voice
import android.util.Base64
import android.webkit.WebView
import androidx.activity.result.ActivityResult
import app.tauri.PermissionState
import app.tauri.annotation.ActivityCallback
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.Permission
import app.tauri.annotation.PermissionCallback
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import com.google.zxing.BinaryBitmap
import com.google.zxing.PlanarYUVLuminanceSource
import com.google.zxing.ReaderException
import com.google.zxing.common.HybridBinarizer
import com.google.zxing.qrcode.QRCodeReader
import java.io.File
import java.util.Locale
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicLong

@InvokeArg
class ListenArgs {
    var lang: String = "en-US"
}

@InvokeArg
class SpeakArgs {
    var text: String = ""
    var lang: String = "en-US"
    var male: Boolean = true
    var rate: Float = 1f
    var voice: String = "bm_george"
    var style: String = UltronVoiceFx.STYLE_JARVIS
    var engine: String = "auto" // auto | custom | phone
}

@InvokeArg
class WarmVoiceArgs {
    var lang: String = "en-GB"
    var voice: String = "bm_george"
    var engine: String = "auto"
}

@InvokeArg
class QrArgs {
    var gray: String = "" // base64, one brightness byte per pixel
    var width: Int = 0
}

/**
 * The phone's own ears and voice for the Ultron HUD (Android's WebView has no
 * Web Speech API).
 * - listen: one sentence via SpeechRecognizer.
 * - speak: on-device neural TTS (Kokoro-82M / custom Piper .onnx via Sherpa-ONNX)
 *   with JARVIS (clean British) and Ultron (deep metallic) DSP presets, falling back
 *   to Android TextToSpeech (also with optional Ultron DSP) when the neural pack is
 *   not installed or for languages outside the English Kokoro lexicon.
 * - voiceget / voicestatus / voicedelete / voicewarm / voiceimport / voiceimportdelete:
 *   manage the offline neural voice pack and user-imported custom .onnx voices.
 * - stop: cut both listening and speaking off immediately.
 * - qr: decode a QR code from one camera frame.
 */
@TauriPlugin(
    permissions = [Permission(strings = [Manifest.permission.RECORD_AUDIO], alias = "microphone")]
)
class VoicePlugin(private val activity: Activity) : Plugin(activity) {
    private var recognizer: SpeechRecognizer? = null
    private var pending: Invoke? = null // the listen call still waiting for a sentence
    private var disconnects = 0 // error 11s in a row, without a sentence in between
    private var tts: TextToSpeech? = null
    @Volatile private var ttsReady = false
    private val ttsInitLatch = CountDownLatch(1)
    private val chosen = ConcurrentHashMap<String, Voice>() // looked up once: a phone has hundreds of voices
    private val broken = ConcurrentHashMap.newKeySet<String>() // voices that failed since the app opened
    private val sentences = ConcurrentHashMap<String, Pair<SpeakArgs, Voice?>>() // what is being said, in which chosen voice
    @Volatile private var using: Voice? = null
    @Volatile private var onlineAgain = 0L // no internet: leave the online voices alone until then
    private val speaking = ConcurrentHashMap<String, Invoke>()
    private val ttsLatches = ConcurrentHashMap<String, Pair<CountDownLatch, (Boolean) -> Unit>>()

    private val neural by lazy { NeuralVoiceEngine(activity) }
    private val speechExec = Executors.newSingleThreadExecutor()
    private val ioExec = Executors.newSingleThreadExecutor()
    private val speakGen = AtomicLong(0L)

    override fun load(webView: WebView) {
        tts = TextToSpeech(activity) { status ->
            ttsReady = status == TextToSpeech.SUCCESS
            tts?.setOnUtteranceProgressListener(object : UtteranceProgressListener() {
                override fun onStart(id: String) {}
                override fun onDone(id: String) = finish(id, ok = true)
                @Deprecated("Deprecated in Java")
                override fun onError(id: String) = failed(id)
                override fun onStop(id: String, interrupted: Boolean) = finish(id, ok = false)
            })
            ttsInitLatch.countDown()
        }
    }

    @Command
    fun listen(invoke: Invoke) {
        if (getPermissionState("microphone") != PermissionState.GRANTED) {
            requestPermissionForAlias("microphone", invoke, "micAnswered")
            return
        }
        startListening(invoke)
    }

    @PermissionCallback
    private fun micAnswered(invoke: Invoke) {
        if (getPermissionState("microphone") == PermissionState.GRANTED) startListening(invoke)
        else invoke.reject("Microphone permission denied")
    }

    private fun startListening(invoke: Invoke) {
        val args = invoke.parseArgs(ListenArgs::class.java)
        activity.runOnUiThread {
            if (!SpeechRecognizer.isRecognitionAvailable(activity)) {
                invoke.reject("This phone has no speech recognizer")
                return@runOnUiThread
            }
            if (pending != null) {
                recognizer?.cancel()
                answer(pending, "") // a newer listen replaces it
            }
            pending = invoke
            begin(invoke, args.lang)
        }
    }

    /** Resolve a waiting listen once with what was heard ("" means listen again). */
    private fun answer(invoke: Invoke?, text: String) {
        if (invoke == null || pending !== invoke) return
        pending = null
        disconnects = 0
        val out = JSObject()
        out.put("text", text)
        invoke.resolve(out)
    }

    private fun fail(invoke: Invoke, error: Int) {
        if (pending !== invoke) return
        pending = null
        invoke.reject(if (error == SpeechRecognizer.ERROR_SERVER_DISCONNECTED) "Your phone's speech service isn't answering. Tap the core to try again." else "Speech recognizer error $error")
    }

    // One recognizer, reused. Destroying and re-binding it for every sentence makes some
    // phones' recognition service drop the connection: error 11, ERROR_SERVER_DISCONNECTED.
    private fun begin(invoke: Invoke, lang: String) {
        if (pending !== invoke) return // stopped or replaced while waiting to retry
        val r = recognizer ?: SpeechRecognizer.createSpeechRecognizer(activity).also { recognizer = it }
        r.setRecognitionListener(object : RecognitionListener {
            override fun onResults(results: Bundle) {
                answer(invoke, results.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull() ?: "")
            }
            override fun onError(error: Int) {
                // A dropped recognizer may send more errors after its first: those are not about the new one.
                if (pending !== invoke || recognizer !== r) return
                when (error) {
                    // silence, nothing matched, or cut off by stop: just listen again
                    SpeechRecognizer.ERROR_NO_MATCH, SpeechRecognizer.ERROR_SPEECH_TIMEOUT,
                    SpeechRecognizer.ERROR_CLIENT, SpeechRecognizer.ERROR_RECOGNIZER_BUSY -> answer(invoke, "")
                    // The recognition service went away (seen on an Honor and a Pixel 11, also while
                    // nobody speaks): start over with a fresh one, a few times, slower each time: a new
                    // connection made while the old one still closes is dropped with it.
                    SpeechRecognizer.ERROR_SERVER_DISCONNECTED -> {
                        recognizer?.destroy()
                        recognizer = null
                        if (++disconnects <= 3) {
                            Handler(Looper.getMainLooper()).postDelayed({ begin(invoke, lang) }, 1_000L * disconnects)
                        } else {
                            disconnects = 0
                            fail(invoke, error)
                        }
                    }
                    else -> fail(invoke, error)
                }
            }
            override fun onReadyForSpeech(params: Bundle?) {}
            override fun onBeginningOfSpeech() {}
            override fun onRmsChanged(rmsdB: Float) {}
            override fun onBufferReceived(buffer: ByteArray?) {}
            override fun onEndOfSpeech() {}
            override fun onPartialResults(partialResults: Bundle?) {}
            override fun onEvent(eventType: Int, params: Bundle?) {}
        })
        r.startListening(Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
            putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
            putExtra(RecognizerIntent.EXTRA_LANGUAGE, lang)
            putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, false)
            // Android 13 and newer: words of ours it otherwise hears wrong ("orb mode" became "OB mode")
            putStringArrayListExtra("android.speech.extra.BIASING_STRINGS", arrayListOf("Ultron", "orb mode", "humanoid mode", "Pilot"))
        })
    }

    /** The voice you chose in Settings. Where the phone has none, its usual one, lowered or raised. */
    private fun choose(t: TextToSpeech, want: Locale, male: Boolean) {
        // Without that language Android silently keeps the last one: English read by a Hindi voice.
        val locale = if (t.setLanguage(want) >= TextToSpeech.LANG_AVAILABLE) want else Locale.US.also { t.language = it }
        val key = "$locale $male"
        val voice = chosen[key] ?: find(t, locale, male)?.also { if (!it.isNetworkConnectionRequired) chosen[key] = it }
        using = voice?.takeIf { t.setVoice(it) == TextToSpeech.SUCCESS }
        val sex = if (using != null) male else runCatching { t.voice?.name }.getOrNull()?.let { VoiceRules.isMale(it) }
        t.setPitch(if (sex == male) 1f else if (male) 0.75f else 1.2f)
    }

    private fun find(t: TextToSpeech, locale: Locale, male: Boolean): Voice? {
        val all = runCatching { t.voices.orEmpty().filterNotNull() }.getOrDefault(emptyList())
            .filter { it.name !in broken && (!it.isNetworkConnectionRequired || System.currentTimeMillis() > onlineAgain) }
        val best = VoiceRules.pick(all.map {
            VoiceInfo(it.name, iso(it.locale), land(it.locale), it.quality, it.isNetworkConnectionRequired,
                TextToSpeech.Engine.KEY_FEATURE_NOT_INSTALLED !in it.features.orEmpty())
        }, iso(locale), land(locale), male)
        return all.firstOrNull { it.name == best?.name }
    }

    private fun fallbackLocale(args: SpeakArgs): Locale =
        if (args.lang.lowercase().startsWith("en") && NeuralVoiceRules.isBritishVoice(args.voice)) Locale.UK
        else Locale.forLanguageTag(args.lang)

    /** One sentence through Android TTS. A broken voice is skipped from then on and the line retried. */
    private fun sayAndroid(id: String, args: SpeakArgs, gen: Long) {
        val t = tts ?: return finish(id, ok = false)
        synchronized(speaking) {
            if (speakGen.get() != gen) return finish(id, ok = false)
            choose(t, fallbackLocale(args), args.male)
            t.setSpeechRate(NeuralVoiceRules.effectiveRate(args.rate, args.style))
            sentences[id] = args to using
            if (t.speak(args.text, TextToSpeech.QUEUE_ADD, null, id) != TextToSpeech.SUCCESS) failed(id)
        }
    }

    /**
     * Render one sentence via Android TTS into a temporary WAV file, run UltronVoiceFx
     * metallic DSP + silence trim, and play via AudioTrack. Returns false to fall back to tts.speak.
     */
    private fun speakAndroidWithFx(args: SpeakArgs, gen: Long): Boolean {
        val t = tts ?: return false
        val id = "fx-${UUID.randomUUID()}"
        val wavFile = File(activity.cacheDir, "$id.wav")
        val latch = CountDownLatch(1)
        var synthOk = false
        ttsLatches[id] = latch to { ok -> synthOk = ok }
        return try {
            val started = synchronized(speaking) {
                if (speakGen.get() != gen) return true
                choose(t, fallbackLocale(args), args.male)
                t.setSpeechRate(NeuralVoiceRules.effectiveRate(args.rate, args.style))
                t.synthesizeToFile(args.text, null, wavFile, id) == TextToSpeech.SUCCESS
            }
            if (!started) return false
            latch.await(15, TimeUnit.SECONDS)
            if (speakGen.get() != gen) return true
            if (!synthOk || !wavFile.isFile || wavFile.length() < 44L) return false
            val decoded = UltronVoiceFx.decodePcm16Wav(wavFile.readBytes()) ?: return false
            val (samples, sr) = decoded
            if (samples.isEmpty()) return false
            val processed = UltronVoiceFx.process(samples, sr, args.style)
            if (speakGen.get() != gen) return true
            neural.playFloatPcm(processed, sr)
            true
        } catch (_: Throwable) {
            false
        } finally {
            ttsLatches.remove(id)
            wavFile.delete()
        }
    }

    private fun speakAndroidBlocking(args: SpeakArgs, gen: Long) {
        if (!ttsReady) runCatching { ttsInitLatch.await(1500, TimeUnit.MILLISECONDS) }
        if (tts == null || !ttsReady || speakGen.get() != gen) return

        // Even before downloading the neural voice pack (or for Hindi/Spanish/Portuguese),
        // Ultron metallic preset runs the exact UltronVoiceFx filter on Android TTS audio.
        if (UltronVoiceFx.styleAmount(args.style) > 0f && speakAndroidWithFx(args, gen)) return
        if (speakGen.get() != gen) return

        val id = UUID.randomUUID().toString()
        val latch = CountDownLatch(1)
        ttsLatches[id] = latch to {}
        sayAndroid(id, args, gen)
        runCatching { latch.await(60, TimeUnit.SECONDS) }
        ttsLatches.remove(id)
    }

    private fun failed(id: String) {
        val (args, voice) = sentences.remove(id) ?: return finish(id, ok = false)
        if (voice == null || !ttsLatches.containsKey(id)) return finish(id, ok = false)
        if (voice.isNetworkConnectionRequired) onlineAgain = System.currentTimeMillis() + 60_000
        else {
            broken.add(voice.name)
            chosen.values.removeAll { it.name == voice.name }
        }
        sayAndroid(id, args, speakGen.get())
    }

    private fun finish(id: String, ok: Boolean) {
        sentences.remove(id)
        ttsLatches.remove(id)?.let { (latch, cb) ->
            cb(ok)
            latch.countDown()
        }
        speaking.remove(id)?.resolve()
    }

    private fun iso(l: Locale) = runCatching { l.isO3Language }.getOrDefault(l.language)
    private fun land(l: Locale) = runCatching { l.isO3Country }.getOrDefault(l.country)

    @Command
    fun speak(invoke: Invoke) {
        val args = invoke.parseArgs(SpeakArgs::class.java)
        val gen = speakGen.get()
        val id = UUID.randomUUID().toString()
        speaking[id] = invoke
        speechExec.execute {
            try {
                if (speakGen.get() != gen) return@execute
                val spokeNeural = when (args.engine) {
                    "phone" -> false
                    "custom" -> neural.speak(args.text, args.voice, args.lang, args.male, args.rate, args.style, useCustom = true) ||
                        neural.speak(args.text, args.voice, args.lang, args.male, args.rate, args.style, useCustom = false)
                    else -> neural.speak(args.text, args.voice, args.lang, args.male, args.rate, args.style, useCustom = false)
                }
                if (!spokeNeural && speakGen.get() == gen) {
                    speakAndroidBlocking(args, gen)
                }
            } finally {
                speaking.remove(id)?.resolve()
            }
        }
    }

    @Command
    fun voiceget(invoke: Invoke) {
        ioExec.execute {
            val err = neural.startDownload()
            if (err != null) invoke.reject(err) else invoke.resolve()
        }
    }

    @Command
    fun voicestatus(invoke: Invoke) {
        ioExec.execute {
            val s = neural.status()
            invoke.resolve(JSObject().apply {
                put("state", s.state)
                put("done", s.done)
                put("sizeMb", s.sizeMb)
                put("customReady", s.customReady)
                put("customName", s.customName)
                put("customKind", s.customKind)
            })
        }
    }

    @Command
    fun voicedelete(invoke: Invoke) {
        ioExec.execute {
            neural.deletePack()
            invoke.resolve()
        }
    }

    @Command
    fun voicewarm(invoke: Invoke) {
        val args = invoke.parseArgs(WarmVoiceArgs::class.java)
        neural.warm(args.lang, args.voice, preferCustom = args.engine == "custom")
        invoke.resolve()
    }

    /** Open Android's folder picker (no storage permissions needed) to import a custom .onnx voice. */
    @Command
    fun voiceimport(invoke: Invoke) {
        val intent = Intent(Intent.ACTION_OPEN_DOCUMENT_TREE).apply {
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        }
        startActivityForResult(invoke, intent, "onVoiceFolderPicked")
    }

    @ActivityCallback
    private fun onVoiceFolderPicked(invoke: Invoke, result: ActivityResult) {
        val uri = result.data?.data
        if (result.resultCode != Activity.RESULT_OK || uri == null) {
            invoke.resolve(JSObject().apply { put("cancelled", true) })
            return
        }
        ioExec.execute {
            neural.importFromTree(uri)
                .onSuccess { (name, kind) ->
                    invoke.resolve(JSObject().apply {
                        put("cancelled", false)
                        put("name", name)
                        put("kind", kind)
                    })
                }
                .onFailure { err ->
                    invoke.reject(err.message ?: "Could not import that voice folder.")
                }
        }
    }

    @Command
    fun voiceimportdelete(invoke: Invoke) {
        ioExec.execute {
            neural.deleteCustom()
            invoke.resolve()
        }
    }

    @Command
    fun stop(invoke: Invoke) {
        speakGen.incrementAndGet()
        neural.stopPlayback()
        activity.runOnUiThread {
            recognizer?.cancel()
            answer(pending, "") // the page stops waiting too
        }
        tts?.stop()
        ttsLatches.values.forEach { (latch, cb) -> cb(false); latch.countDown() }
        ttsLatches.clear()
        sentences.clear()
        speaking.values.forEach { it.resolve() }
        speaking.clear()
        invoke.resolve()
    }

    @Command
    fun qr(invoke: Invoke) {
        val args = invoke.parseArgs(QrArgs::class.java)
        val gray = Base64.decode(args.gray, Base64.DEFAULT)
        val w = args.width
        if (w <= 0 || gray.size < w || gray.size > 4_000_000) return invoke.reject("Bad picture")
        val h = gray.size / w
        val out = JSObject()
        val picture = PlanarYUVLuminanceSource(gray, w, h, 0, 0, w, h, false)
        out.put("text", try {
            QRCodeReader().decode(BinaryBitmap(HybridBinarizer(picture))).text
        } catch (_: ReaderException) {
            "" // no code in this picture
        })
        invoke.resolve(out)
    }

    override fun onDestroy() {
        speakGen.incrementAndGet()
        recognizer?.destroy()
        tts?.shutdown()
        neural.release()
        speechExec.shutdownNow()
        ioExec.shutdownNow()
        super.onDestroy()
    }
}
