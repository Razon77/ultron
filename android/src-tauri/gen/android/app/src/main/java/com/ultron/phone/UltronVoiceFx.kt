package com.ultron.phone

import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min
import kotlin.math.sin
import kotlin.math.sqrt
import kotlin.math.tan

/**
 * Pure-Kotlin audio DSP matching PC `src/ultron/ultron_voice.py` (no Android types,
 * so plain JVM unit tests verify the math directly).
 *
 * - "jarvis" / "clean" (amount = 0): trims dead silence and keeps the British neural voice clean.
 * - "ultron" (amount = 1.0): hollow 118 Hz comb resonance + 21 ms layered doubling +
 *   260 Hz 2nd-order Butterworth low-pass bass boost + subtle 46 Hz ring modulation.
 * - "heavy" (amount = 1.6): stronger metallic effect.
 */
object UltronVoiceFx {
    const val STYLE_JARVIS = "jarvis"
    const val STYLE_ULTRON = "ultron"
    const val STYLE_HEAVY = "heavy"

    fun styleAmount(style: String): Float = when (style.lowercase()) {
        STYLE_ULTRON -> 1.0f
        STYLE_HEAVY -> 1.6f
        else -> 0.0f
    }

    /** Trim leading and trailing silence down to a short breath (matches ultron_voice.py). */
    fun trim(audio: FloatArray, sampleRate: Int): FloatArray {
        if (audio.isEmpty() || sampleRate <= 0) return audio
        var first = -1
        var last = -1
        for (i in audio.indices) {
            if (abs(audio[i]) > 0.01f) {
                if (first < 0) first = i
                last = i
            }
        }
        if (first < 0) return audio
        val start = max(0, first - (sampleRate * 0.03).toInt())
        val end = min(audio.size, last + (sampleRate * 0.2).toInt() + 1)
        return audio.copyOfRange(start, end)
    }

    /**
     * Apply the Ultron metallic voice filter when [amount] > 0, or return clean audio when <= 0.
     */
    fun fx(audio: FloatArray, sampleRate: Int, amount: Float = 1.0f): FloatArray {
        if (audio.isEmpty() || sampleRate <= 0) return audio.copyOf()
        if (amount <= 0f) {
            // Keep clean neural voice transparent; only tame clipping peaks if > 0.95.
            var peak = 0f
            for (s in audio) {
                val a = abs(s)
                if (a > peak) peak = a
            }
            if (peak <= 0.95f) return audio.copyOf()
            val scale = 0.95f / peak
            return FloatArray(audio.size) { i -> audio[i] * scale }
        }

        val n = audio.size
        // 1. ~118 Hz feedback comb filter: y[i] = x[i] + 0.5 * y[i - d] (hollow metal-mask ring)
        val combDelay = max(1, (sampleRate * 0.0085).toInt())
        val comb = FloatArray(n)
        for (i in 0 until n) {
            comb[i] = audio[i] + if (i >= combDelay) 0.5f * comb[i - combDelay] else 0f
        }

        // 2. 21 ms delayed copy ("layered voices")
        val lateDelay = max(1, (sampleRate * 0.021).toInt())

        // 3. 2nd-order Butterworth low-pass at 260 Hz (deep chest bass boost)
        val low = butterworthLowPass2(audio, sampleRate, 260.0)

        // 4. 46 Hz subtle ring modulation + mix
        val out = FloatArray(n)
        val twoPiFOverSr = 2.0 * PI * 46.0 / sampleRate
        var peak = 0f
        for (i in 0 until n) {
            val x = audio[i]
            val late = if (i >= lateDelay) audio[i - lateDelay] else 0f
            val ring = x * sin(twoPiFOverSr * i).toFloat()
            val y = x + amount * (0.32f * comb[i] + 0.28f * late + 0.55f * low[i] + 0.12f * ring)
            out[i] = y
            val a = abs(y)
            if (a > peak) peak = a
        }

        val norm = if (peak > 0f) 0.9f / peak else 1f
        for (i in 0 until n) out[i] *= norm
        return out
    }

    /** Trim silence and apply the chosen preset ("jarvis" clean or "ultron" metallic). */
    fun process(audio: FloatArray, sampleRate: Int, style: String): FloatArray =
        fx(trim(audio, sampleRate), sampleRate, styleAmount(style))

    /**
     * Direct-form-II 2nd-order Butterworth low-pass filter (bilinear transform),
     * numerically equivalent to `scipy.signal.butter(2, cutoff / (sr / 2))`.
     */
    internal fun butterworthLowPass2(x: FloatArray, sampleRate: Int, cutoffHz: Double): FloatArray {
        val nyquist = sampleRate * 0.5
        val fc = cutoffHz.coerceIn(10.0, nyquist * 0.95)
        val k = tan(PI * fc / sampleRate)
        val k2 = k * k
        val sqrt2K = sqrt(2.0) * k
        val norm = 1.0 / (1.0 + sqrt2K + k2)
        val b0 = k2 * norm
        val b1 = 2.0 * b0
        val b2 = b0
        val a1 = 2.0 * (k2 - 1.0) * norm
        val a2 = (1.0 - sqrt2K + k2) * norm

        val out = FloatArray(x.size)
        var z1 = 0.0
        var z2 = 0.0
        for (i in x.indices) {
            val xi = x[i].toDouble()
            val yi = b0 * xi + z1
            z1 = b1 * xi - a1 * yi + z2
            z2 = b2 * xi - a2 * yi
            out[i] = yi.toFloat()
        }
        return out
    }

    /**
     * Decode a standard 16-bit PCM RIFF/WAVE byte array into mono float32 samples in [-1, 1]
     * and its sample rate. Returns null if the data is not valid PCM-16 WAV.
     */
    fun decodePcm16Wav(bytes: ByteArray): Pair<FloatArray, Int>? {
        if (bytes.size < 44) return null
        if (ascii(bytes, 0, 4) != "RIFF" || ascii(bytes, 8, 4) != "WAVE") return null

        var pos = 12
        var channels = 0
        var sampleRate = 0
        var bitsPerSample = 0
        var audioFormat = 0
        var dataOffset = -1
        var dataSize = 0

        while (pos + 8 <= bytes.size) {
            val id = ascii(bytes, pos, 4)
            val size = u32le(bytes, pos + 4)
            val chunkStart = pos + 8
            if (size < 0 || chunkStart + size > bytes.size) {
                if (id == "data" && chunkStart < bytes.size) {
                    dataOffset = chunkStart
                    dataSize = bytes.size - chunkStart
                    break
                }
                return null
            }
            when (id) {
                "fmt " -> {
                    if (size < 16) return null
                    audioFormat = u16le(bytes, chunkStart)
                    channels = u16le(bytes, chunkStart + 2)
                    sampleRate = u32le(bytes, chunkStart + 4)
                    bitsPerSample = u16le(bytes, chunkStart + 14)
                }
                "data" -> {
                    dataOffset = chunkStart
                    dataSize = size
                    break
                }
            }
            pos = chunkStart + size + (size and 1)
        }

        if (audioFormat != 1 || bitsPerSample != 16 || channels <= 0 || sampleRate <= 0 || dataOffset < 0) {
            return null
        }
        val frameBytes = channels * 2
        val frames = dataSize / frameBytes
        if (frames <= 0) return FloatArray(0) to sampleRate

        val samples = FloatArray(frames)
        val inv = 1f / (32768f * channels)
        var offset = dataOffset
        for (i in 0 until frames) {
            var sum = 0
            for (c in 0 until channels) {
                val lo = bytes[offset].toInt() and 0xFF
                val hi = bytes[offset + 1].toInt()
                sum += (hi shl 8) or lo
                offset += 2
            }
            samples[i] = sum * inv
        }
        return samples to sampleRate
    }

    private fun ascii(b: ByteArray, off: Int, len: Int): String =
        String(b, off, len, Charsets.US_ASCII)

    private fun u16le(b: ByteArray, off: Int): Int =
        (b[off].toInt() and 0xFF) or ((b[off + 1].toInt() and 0xFF) shl 8)

    private fun u32le(b: ByteArray, off: Int): Int =
        (b[off].toInt() and 0xFF) or
            ((b[off + 1].toInt() and 0xFF) shl 8) or
            ((b[off + 2].toInt() and 0xFF) shl 16) or
            ((b[off + 3].toInt() and 0xFF) shl 24)
}
