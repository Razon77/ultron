package com.ultron.phone

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class NeuralVoiceRulesTest {
    @Test fun pinnedKokoroPackHasValidHashesAndHttpsUrls() {
        val hex64 = Regex("^[0-9a-f]{64}$")
        assertEquals(5, NeuralVoiceRules.KOKORO_FILES.size)
        for (f in NeuralVoiceRules.KOKORO_FILES) {
            assertTrue(f.name, f.size > 0L)
            assertTrue(f.name, hex64.matches(f.sha256))
            assertTrue(NeuralVoiceRules.urlFor(f).startsWith("https://huggingface.co/"))
        }
        assertEquals(NeuralVoiceRules.KOKORO_FILES.sumOf { it.size }, NeuralVoiceRules.TOTAL_SIZE)
    }

    @Test fun mapsJarvisAndUltronSpeakerIdsAccurately() {
        assertEquals(26, NeuralVoiceRules.speakerIdFor("bm_george", maleFallback = true))
        assertEquals(27, NeuralVoiceRules.speakerIdFor("bm_lewis", maleFallback = true))
        assertEquals(24, NeuralVoiceRules.speakerIdFor("bm_daniel", maleFallback = true))
        assertEquals(21, NeuralVoiceRules.speakerIdFor("bf_emma", maleFallback = false))
        assertEquals(11, NeuralVoiceRules.speakerIdFor("am_adam", maleFallback = true))
        // Fallback defaults to British George (male) / Emma (female)
        assertEquals(26, NeuralVoiceRules.speakerIdFor("unknown_voice", maleFallback = true))
        assertEquals(21, NeuralVoiceRules.speakerIdFor("unknown_voice", maleFallback = false))
    }

    @Test fun englishUsesKokoroOtherLanguagesFallBack() {
        for (lang in listOf("en", "en-GB", "en-US", "en-IN", "EN-gb")) {
            assertTrue(lang, NeuralVoiceRules.canUseKokoro(lang))
        }
        for (lang in listOf("hi-IN", "es-ES", "pt-BR", "")) {
            assertFalse(lang, NeuralVoiceRules.canUseKokoro(lang))
        }
    }

    @Test fun britishVoicesAlwaysPreferBritishLexiconFirst() {
        assertEquals(
            listOf("lexicon-gb-en.txt", "lexicon-us-en.txt"),
            NeuralVoiceRules.lexiconOrder("en-US", "bm_george"),
        )
        assertEquals(
            listOf("lexicon-gb-en.txt", "lexicon-us-en.txt"),
            NeuralVoiceRules.lexiconOrder("en-IN", "am_adam"),
        )
        assertEquals(
            listOf("lexicon-us-en.txt", "lexicon-gb-en.txt"),
            NeuralVoiceRules.lexiconOrder("en-US", "am_adam"),
        )
    }

    @Test fun effectiveRateAppliesSteadierCadenceForUltron() {
        assertEquals(1.0f, NeuralVoiceRules.effectiveRate(1.0f, "jarvis"), 1e-4f)
        assertEquals(0.94f, NeuralVoiceRules.effectiveRate(1.0f, "ultron"), 1e-4f)
        assertEquals(0.5f, NeuralVoiceRules.effectiveRate(0.1f, "jarvis"), 1e-4f)
        assertEquals(2.0f, NeuralVoiceRules.effectiveRate(3.0f, "jarvis"), 1e-4f)
    }

    @Test fun inspectCustomFilesHandlesPiperVitsAndKokoroAndRejectsUnsafePaths() {
        val piper = NeuralVoiceRules.inspectCustomFiles(listOf("en_GB-jarvis-medium.onnx", "tokens.txt", "lexicon.txt"))
        assertNotNull(piper)
        assertEquals(CustomVoiceKind.VITS, piper!!.kind)
        assertEquals("en_GB-jarvis-medium.onnx", piper.modelFile)
        assertEquals(listOf("lexicon.txt"), piper.lexiconFiles)
        assertNull(piper.voicesFile)

        val kokoro = NeuralVoiceRules.inspectCustomFiles(listOf("model.int8.onnx", "voices.bin", "tokens.txt", "lexicon-gb-en.txt"))
        assertNotNull(kokoro)
        assertEquals(CustomVoiceKind.KOKORO, kokoro!!.kind)
        assertEquals("voices.bin", kokoro.voicesFile)

        // Missing tokens.txt or missing .onnx -> rejected
        assertNull(NeuralVoiceRules.inspectCustomFiles(listOf("jarvis.onnx")))
        assertNull(NeuralVoiceRules.inspectCustomFiles(listOf("tokens.txt")))

        // Traversal / unsafe file names rejected
        assertNull(NeuralVoiceRules.safeFileName("../model.onnx"))
        assertNull(NeuralVoiceRules.safeFileName("sub/model.onnx"))
        assertNull(NeuralVoiceRules.safeFileName(".hidden.onnx"))
        assertNull(NeuralVoiceRules.inspectCustomFiles(listOf("../evil.onnx", "tokens.txt")))
    }
}
