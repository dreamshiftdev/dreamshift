package dev.taskdesk.mobile

import dev.taskdesk.mobile.vault.Slug
import dev.taskdesk.mobile.vault.SmsCode
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** The code inside an SMS and the words of a code field: every case of web/sms.cases.json (the iPhone's SMSCodeTests
 *  run its `cases`, server/codewords.test.ts its `labels`). */
class SmsCodeTest {
    private val file = Json.parseToJsonElement(javaClass.classLoader!!.getResource("sms.cases.json")!!.readText()).jsonObject

    @Test
    fun codes() {
        val cases = file["cases"]!!.jsonArray.map { it.jsonObject }
        assertTrue(cases.size > 10)
        for (c in cases) {
            val text = c["text"]!!.jsonPrimitive.content
            assertEquals(text, c["want"]!!.jsonPrimitive.contentOrNull, SmsCode.extract(text))
        }
    }

    @Test
    fun labels() {
        for (c in file["labels"]!!.jsonArray.map { it.jsonObject }) {
            val text = c["text"]!!.jsonPrimitive.content
            assertEquals(text, c["want"]!!.jsonPrimitive.boolean, SmsCode.names(text))
        }
    }

    /** server/onepass.ts slugOf: the sealed box's AAD names it, so it must match the server's exactly. */
    @Test
    fun vaultSlugs() {
        assertEquals("privat-geschutzt", Slug.of("Privat (geschützt)"))
        assertEquals("linedesk", Slug.of("  Linedesk  "))
        assertEquals("vault", Slug.of("!!!"))
        assertEquals("a".repeat(40), Slug.of("a".repeat(50)))
    }
}
