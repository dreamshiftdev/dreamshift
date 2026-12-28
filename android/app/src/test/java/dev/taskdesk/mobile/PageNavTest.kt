package dev.taskdesk.mobile

import dev.taskdesk.mobile.api.json
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** web/pagenav.cases.json (the test resources include web/): the same cases as electron/pagenav.test.cjs and the iPhone's. */
class PageNavTest {
    private val cases = json.parseToJsonElement(javaClass.classLoader!!.getResource("pagenav.cases.json")!!.readText())
        .jsonObject["cases"]!!.jsonArray.map { it.jsonObject }

    @Test fun everySharedCase() {
        assertTrue(cases.isNotEmpty())
        val wrong = cases.mapNotNull { c ->
            val got = PageNav.decide(
                c["page"]!!.jsonPrimitive.content,
                c["to"]!!.jsonPrimitive.content,
                c["click"]!!.jsonPrimitive.boolean,
            ).name.lowercase()
            val want = c["expect"]!!.jsonPrimitive.content
            if (got == want) null else "${c["name"]!!.jsonPrimitive.content}: $got, expected $want"
        }
        assertEquals("", wrong.joinToString("\n"))
    }

    // Addresses as the WebView hands them over, with characters java.net.URI alone would refuse.
    @Test fun addressesTheWebViewKeepsAsTheyAre() {
        val page = "http://127.0.0.1:5271/local-browser/AbCdEfGhIjKlMnOpQrStUv/index.html"
        assertEquals(PageNav.Verdict.STAY, PageNav.decide(page, "http://127.0.0.1:5271/local-browser/AbCdEfGhIjKlMnOpQrStUv/a.html?f[a]=1|2#x#y", false))
        assertEquals(PageNav.Verdict.OUTSIDE, PageNav.decide(page, "https://example.org/?q={a}|b^c", true))
        assertEquals(PageNav.Verdict.BLOCK, PageNav.decide(page, "http://127.0.0.1:5271/local-browser/AbCdEfGhIjKlMnOpQrStUv/%2e%2e/ZyXwVuTsRqPoNmLkJiHgFe/a.html", false))
        assertEquals(PageNav.Verdict.BLOCK, PageNav.decide(page, "local-browser/AbCdEfGhIjKlMnOpQrStUv/a.html", true))
        assertEquals(PageNav.Verdict.OTHER, PageNav.decide(null, "https://example.org/", false))
    }

    // Judged from the page that last started loading: not from an address the page set itself (pushState), and a files
    // page that moved its main frame to about:, blob: or data: is still judged as that files page.
    @Test fun aFilesPageKeepsCounting() {
        val files = "http://127.0.0.1:5271/local-browser/AbCdEfGhIjKlMnOpQrStUv/index.html"
        val from = PageNav.From()
        assertEquals(null, from.page())
        from.loaded(files)
        assertEquals(files, from.page())
        for (shown in listOf("about:blank", "blob:null/6f1c2a7e-0d3b-4f8e-9a51-2b7c4d9e0f13", "data:text/html,hi")) {
            from.started(shown)
            assertEquals(files, from.page())
            assertEquals(PageNav.Verdict.BLOCK, PageNav.decide(from.page(), "https://example.org/", false))
        }
        // A web page that starts ends it; the app loading another address itself too.
        from.started("https://example.org/a")
        from.started("data:text/html,hi")
        assertEquals(null, from.page())
        from.started(files)
        from.loaded("https://example.org/")
        assertEquals(PageNav.Verdict.OTHER, PageNav.decide(from.page(), "https://example.org/", false))
        assertTrue(PageNav.isFilesPage(files))
        assertTrue(!PageNav.isFilesPage("http://127.0.0.1:5271/s/0123456789abcdef/"))
    }
}
