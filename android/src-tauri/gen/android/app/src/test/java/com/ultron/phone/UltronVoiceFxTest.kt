package com.ultron.phone

import java.nio.ByteBuffer
import java.nio.ByteOrder
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.sin
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class UltronVoiceFxTest {
    @Test fun styleAmountsMatchPresets() {
        assertEquals(0f, UltronVoiceFx.styleAmount("jarvis"), 1e-6f)
        assertEquals(0f, UltronVoiceFx.styleAmount("clean"), 1e-6f)
        assertEquals(1.0f, UltronVoiceFx.styleAmount("ultron"), 1e-6f)
        assertEquals(1.6f, UltronVoiceFx.styleAmount("heavy"), 1e-6f)
    }

    @Test fun cleanPresetKeepsAudioTransparent() {
        val sr = 24_000
        val tone = FloatArray(sr / 10) { i -> (0.5 * sin(2.0 * PI * 220.0 * i / sr)).toFloat() }
        val clean = UltronVoiceFx.fx(tone, sr, 0f)
        assertEquals(tone.size, clean.size)
        for (i in tone.indices) assertEquals(tone[i], clean[i], 1e-6f)
    }

    @Test fun cleanPresetSoftlyClampsClippingAudio() {
        val clipped = floatArrayOf(-1.5f, 0.5f, 1.5f)
        val out = UltronVoiceFx.fx(clipped, 24_000, 0f)
        assertEquals(0.95f, out.maxOf { abs(it) }, 1e-4f)
    }

    @Test fun ultronPresetTransformsAndNormalizesToZeroPointNine() {
        val sr = 24_000
        val tone = FloatArray(sr) { i -> (0.5 * sin(2.0 * PI * 220.0 * i / sr)).toFloat() }
        val out = UltronVoiceFx.fx(tone, sr, 1.0f)
        assertEquals(tone.size, out.size)
        val peak = out.maxOf { abs(it) }
        assertEquals(0.9f, peak, 0.01f)
        val diff = out.indices.maxOf { abs(out[it] - tone[it]) }
        assertTrue("Ultron FX should audibly alter waveform", diff > 0.1f)
    }

    @Test fun trimCutsLongSilenceWhileKeepingBreathMargins() {
        val sr = 10_000
        val padded = FloatArray(sr * 3) // 3 s
        // 0.2 s burst in the middle (1.0 s .. 1.2 s)
        for (i in sr until (sr * 1.2).toInt()) padded[i] = 0.5f
        val trimmed = UltronVoiceFx.trim(padded, sr)
        // Expected length: 0.03s + 0.2s + 0.2s = ~0.43s (~4300 samples)
        assertTrue(trimmed.size in 4200..4400)
        assertTrue(trimmed.maxOf { abs(it) } >= 0.5f)
    }

    @Test fun trimHandlesSilentAndEmptyAudioSafely() {
        assertEquals(0, UltronVoiceFx.trim(FloatArray(0), 24_000).size)
        val silent = FloatArray(1000)
        assertEquals(1000, UltronVoiceFx.trim(silent, 24_000).size)
    }

    @Test fun butterworthAttenuatesHighFrequencies() {
        val sr = 24_000
        val low = FloatArray(sr) { i -> sin(2.0 * PI * 100.0 * i / sr).toFloat() }
        val high = FloatArray(sr) { i -> sin(2.0 * PI * 4000.0 * i / sr).toFloat() }
        val lowOut = UltronVoiceFx.butterworthLowPass2(low, sr, 260.0)
        val highOut = UltronVoiceFx.butterworthLowPass2(high, sr, 260.0)
        // Measure steady-state amplitude in the second half
        val lowPeak = lowOut.slice(sr / 2 until sr).maxOf { abs(it) }
        val highPeak = highOut.slice(sr / 2 until sr).maxOf { abs(it) }
        assertTrue("100 Hz should pass cleanly (peak=$lowPeak)", lowPeak > 0.9f)
        assertTrue("4000 Hz should be strongly attenuated (peak=$highPeak)", highPeak < 0.02f)
    }

    @Test fun decodePcm16WavParsesMonoAndStereoAndRejectsBadData() {
        val wavMono = buildPcm16Wav(sampleRate = 22_050, channels = 1, pcm = shortArrayOf(0, 16384, -16384))
        val parsed = UltronVoiceFx.decodePcm16Wav(wavMono)
        assertNotNull(parsed)
        assertEquals(22_050, parsed!!.second)
        assertEquals(3, parsed.first.size)
        assertEquals(0.5f, parsed.first[1], 1e-4f)
        assertEquals(-0.5f, parsed.first[2], 1e-4f)

        val wavStereo = buildPcm16Wav(sampleRate = 16_000, channels = 2, pcm = shortArrayOf(16384, -16384, 16384, 16384))
        val stereo = UltronVoiceFx.decodePcm16Wav(wavStereo)!!
        assertEquals(16_000, stereo.second)
        assertEquals(2, stereo.first.size)
        assertEquals(0f, stereo.first[0], 1e-4f)
        assertEquals(0.5f, stereo.first[1], 1e-4f)

        assertNull(UltronVoiceFx.decodePcm16Wav(ByteArray(10)))
        assertNull(UltronVoiceFx.decodePcm16Wav("NOT_A_WAV_FILE_AT_ALL_1234567890123456789012345".toByteArray()))
    }

    private fun buildPcm16Wav(sampleRate: Int, channels: Int, pcm: ShortArray): ByteArray {
        val dataBytes = pcm.size * 2
        val buf = ByteBuffer.allocate(44 + dataBytes).order(ByteOrder.LITTLE_ENDIAN)
        buf.put("RIFF".toByteArray(Charsets.US_ASCII))
        buf.putInt(36 + dataBytes)
        buf.put("WAVE".toByteArray(Charsets.US_ASCII))
        buf.put("fmt ".toByteArray(Charsets.US_ASCII))
        buf.putInt(16)
        buf.putShort(1) // PCM
        buf.putShort(channels.toShort())
        buf.putInt(sampleRate)
        buf.putInt(sampleRate * channels * 2)
        buf.putShort((channels * 2).toShort())
        buf.putShort(16)
        buf.put("data".toByteArray(Charsets.US_ASCII))
        buf.putInt(dataBytes)
        for (s in pcm) buf.putShort(s)
        return buf.array()
    }
}
