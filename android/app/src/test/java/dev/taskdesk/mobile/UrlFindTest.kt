package dev.taskdesk.mobile

import dev.taskdesk.mobile.api.ChatEvent
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Test

/** Every case of web/urlfind.cases.json (made for web/urlfind.ts; the web and the iPhone run them too). */
class UrlFindTest {
    private val cases = Json.parseToJsonElement(javaClass.classLoader!!.getResource("urlfind.cases.json")!!.readText()).jsonObject
    private val find = Regex("""https?://${UrlFind.char("<>")}+""")

    @Test fun found() {
        for (c in cases["found"]!!.jsonArray.map { it.jsonObject }) {
            val got = find.find(c["text"]!!.jsonPrimitive.content)?.value?.let { UrlFind.end(it) }
            assertEquals(c["name"]!!.jsonPrimitive.content, c["url"]!!.jsonPrimitive.content, got)
        }
    }

    @Test fun ends() {
        for (c in cases["ends"]!!.jsonArray.map { it.jsonObject }) {
            val url = c["url"]!!.jsonPrimitive.content
            assertEquals(url, c["out"]!!.jsonPrimitive.content, UrlFind.end(url, c["md"]!!.jsonPrimitive.boolean))
        }
    }

    @Test fun theChatLinkListEndsThereToo() {
        val zoom = "https://us02web.zoom.us/j/123456789?pwd=a%2Bb"
        val ev = ChatEvent(id = "a", at = 1.0, kind = "assistant", text = "انضم \u200e$zoom\u200f، الآن")
        assertEquals(listOf(zoom), ChatLinks.extract(listOf(ev)).map { it.url })
    }
}
