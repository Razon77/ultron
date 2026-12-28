package com.ultron.phone

/** One pinned file of the on-device Kokoro-82M neural voice pack. */
data class NeuralModelFile(val name: String, val size: Long, val sha256: String)

enum class CustomVoiceKind { KOKORO, VITS }

/** Validated layout of a user-imported custom .onnx voice directory. */
data class CustomVoiceLayout(
    val modelFile: String,
    val tokensFile: String,
    val voicesFile: String?,
    val lexiconFiles: List<String>,
    val kind: CustomVoiceKind,
)

/**
 * Pure-Kotlin rules for on-device neural voices (Kokoro-82M int8 & custom Piper/VITS .onnx),
 * kept free of Android types so plain JVM tests verify voice selection, pinned hashes, and import safety.
 */
object NeuralVoiceRules {
    // Kokoro-82M v1.0 int8 (Apache-2.0) pinned to a single published revision.
    const val KOKORO_COMMIT = "d384ef19c482b7ada4a247f3441a652c9c3a7c87"
    const val KOKORO_BASE_URL = "https://huggingface.co/csukuangfj/kokoro-int8-multi-lang-v1_0/resolve/$KOKORO_COMMIT"

    val KOKORO_FILES = listOf(
        NeuralModelFile(
            name = "model.int8.onnx",
            size = 114_260_535L,
            sha256 = "6bd8278f9da7ef00b4efba1478b05a8d284187dc3de441685ffe23e96c13ec61",
        ),
        NeuralModelFile(
            name = "voices.bin",
            size = 28_200_960L,
            sha256 = "1c5a5b983d3d50d8586d437a51f3faa2da7919ce76a013c081e65671a3447c29",
        ),
        NeuralModelFile(
            name = "lexicon-gb-en.txt",
            size = 6_366_635L,
            sha256 = "c4cbb37316f62210dff52718a7afcaae24f50c032cc75ab47ae67b831d1049e7",
        ),
        NeuralModelFile(
            name = "lexicon-us-en.txt",
            size = 5_956_885L,
            sha256 = "7daaab53a181be9885b853a8582bf1838186317e5dadacbcef9c426d6fa0da14",
        ),
        NeuralModelFile(
            name = "tokens.txt",
            size = 687L,
            sha256 = "6ebb6bb288f20f3ae8d004d3c2ca27697da27c037d75e81a60e2a6a663f95425",
        ),
    )

    val TOTAL_SIZE: Long = KOKORO_FILES.sumOf { it.size }
    const val REQUIRED_FREE_SPACE: Long = 350_000_000L
    const val MAX_CUSTOM_BYTES: Long = 500_000_000L

    /** Speaker IDs from sherpa-onnx kokoro v1.0 voices.bin (54 speakers). */
    val KOKORO_SPEAKERS: Map<String, Int> = mapOf(
        "af_bella" to 2,
        "af_heart" to 3,
        "am_adam" to 11,
        "am_michael" to 16,
        "bf_alice" to 20,
        "bf_emma" to 21,
        "bf_isabella" to 22,
        "bf_lily" to 23,
        "bm_daniel" to 24,
        "bm_fable" to 25,
        "bm_george" to 26, // crisp British male — JARVIS default
        "bm_lewis" to 27,
    )

    fun urlFor(file: NeuralModelFile): String = "$KOKORO_BASE_URL/${file.name}"

    fun speakerIdFor(voiceId: String, maleFallback: Boolean): Int =
        KOKORO_SPEAKERS[voiceId] ?: if (maleFallback) 26 else 21

    fun isBritishVoice(voiceId: String): Boolean =
        voiceId.startsWith("bm_") || voiceId.startsWith("bf_")

    /**
     * Our pinned Kokoro pack ships Apache-2.0 British & US English lexicons (no GPL espeak-ng).
     * Non-English utterances fall back cleanly to Android TTS + Ultron DSP.
     */
    fun canUseKokoro(lang: String): Boolean =
        lang.lowercase().startsWith("en")

    /** British pronunciation first for British voices (JARVIS) and en-GB/en-IN; US first for en-US American voices. */
    fun lexiconOrder(lang: String, voiceId: String): List<String> =
        if (!isBritishVoice(voiceId) && lang.equals("en-US", ignoreCase = true)) {
            listOf("lexicon-us-en.txt", "lexicon-gb-en.txt")
        } else {
            listOf("lexicon-gb-en.txt", "lexicon-us-en.txt")
        }

    /** Slightly steadier cadence in Ultron mode (matches PC ultron_voice.py RATE = -6%). */
    fun effectiveRate(rate: Float, style: String): Float {
        val factor = if (style.equals(UltronVoiceFx.STYLE_ULTRON, ignoreCase = true) ||
            style.equals(UltronVoiceFx.STYLE_HEAVY, ignoreCase = true)
        ) 0.94f else 1.0f
        return (rate * factor).coerceIn(0.5f, 2.0f)
    }

    /** Reject path separators, parent traversals, NUL bytes, and hidden dot-files. */
    fun safeFileName(raw: String): String? {
        val name = raw.trim()
        if (name.isEmpty() || name.length > 160) return null
        if (name.startsWith('.') || '/' in name || '\\' in name || '\u0000' in name || ".." in name) return null
        return name
    }

    /**
     * Inspect files inside a user-picked custom voice folder.
     * Supports custom Piper/VITS (.onnx + tokens.txt + optional lexicon.txt)
     * and custom Kokoro (.onnx + voices.bin + tokens.txt + optional lexicons).
     */
    fun inspectCustomFiles(rawNames: List<String>): CustomVoiceLayout? {
        val names = rawNames.mapNotNull(::safeFileName).sorted()
        val onnxFiles = names.filter { it.endsWith(".onnx", ignoreCase = true) }
        val model = onnxFiles.firstOrNull { it.startsWith("model", ignoreCase = true) }
            ?: onnxFiles.firstOrNull()
            ?: return null
        val tokens = names.firstOrNull { it.equals("tokens.txt", ignoreCase = true) } ?: return null
        val voices = names.firstOrNull { it.equals("voices.bin", ignoreCase = true) }
        val lexicons = names.filter {
            it.endsWith(".txt", ignoreCase = true) && it.contains("lexicon", ignoreCase = true)
        }
        val kind = if (voices != null) CustomVoiceKind.KOKORO else CustomVoiceKind.VITS
        return CustomVoiceLayout(
            modelFile = model,
            tokensFile = tokens,
            voicesFile = voices,
            lexiconFiles = lexicons,
            kind = kind,
        )
    }
}
