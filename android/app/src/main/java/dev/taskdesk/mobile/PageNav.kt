package dev.taskdesk.mobile

import java.net.URI

/**
 * Where a page of a task's files (/local-browser/<token>/…, legacy /preview/<token>/…) may go: the rule of
 * electron/pagenav.cjs (the reference) and the iPhone's PageNav.swift, with the same cases (web/pagenav.cases.json,
 * PageNavTest). Plain JVM classes, so the test runs without a phone.
 *
 * A page reads the files of its folder, so it stays at its own address: the same /local-browser/<token>/ on the same
 * server stays in the view (STAY), and so do about:, blob: and data: (nothing leaves the phone). Anywhere else opens
 * only on a person's own tap, outside the view, like any link (OUTSIDE); without one (a script, a refresh, a page's
 * own redirect) it goes nowhere (BLOCK). OTHER: the page showing is no page of a task's files, so this rule says
 * nothing.
 */
object PageNav {
    enum class Verdict { STAY, OUTSIDE, BLOCK, OTHER }

    // JS's \w without the u flag is ASCII only, so the token is spelled out.
    private val SCOPE = Regex("^/(?:local-browser|preview)/[A-Za-z0-9_-]{16,40}/")

    /** `page`: the address of the page that shows now; `to`: where it goes; `click`: a person's own tap. */
    fun decide(page: String?, to: String, click: Boolean): Verdict {
        val p = parse(page) ?: return Verdict.OTHER
        val scope = scopeOf(p) ?: return Verdict.OTHER
        val t = parse(to) ?: return Verdict.BLOCK
        val ts = t.scheme.lowercase()
        if (ts == "about" || ts == "blob" || ts == "data") return Verdict.STAY
        if (sameOrigin(p, t) && pathOf(t)?.startsWith(scope) == true) return Verdict.STAY
        return if (click) Verdict.OUTSIDE else Verdict.BLOCK
    }

    /** A page of a task's files: http(s) under /local-browser/<token>/ or /preview/<token>/. */
    fun isFilesPage(page: String?): Boolean = parse(page)?.let(::scopeOf) != null

    private fun scopeOf(p: URI): String? {
        val s = p.scheme.lowercase()
        if (s != "http" && s != "https") return null
        return pathOf(p)?.let { SCOPE.find(it)?.value }
    }

    /**
     * The page one WebView judges its navigations from: the page that last started loading in its main frame (`started`,
     * from onPageStarted; the app's own loads too, `loaded`), never the WebView's address now, which a page changes with
     * history.pushState without a load. A files page can move its main frame to about:, blob: or data:; from there that
     * files page counts.
     */
    class From {
        @Volatile private var shown: String? = null
        @Volatile private var files: String? = null

        /** The app itself loads `address`. */
        fun loaded(address: String?) = started(address)

        /** A page started loading in the main frame. */
        fun started(address: String?) {
            shown = address
            if (!inPlace(address)) files = address?.takeIf(PageNav::isFilesPage)
        }

        /** The page to pass to [decide]. */
        fun page(): String? = if (inPlace(shown)) files else shown

        private fun inPlace(a: String?): Boolean {
            val scheme = a?.trimStart()?.substringBefore(':', "")?.lowercase() ?: return false
            return scheme == "about" || scheme == "blob" || scheme == "data"
        }
    }

    /** An absolute address, as a browser reads it; a relative one or one that does not parse is null. */
    private fun parse(s: String?): URI? {
        if (s == null) return null
        // A browser drops tabs and line breaks anywhere and spaces and control characters at the ends.
        val clean = s.filterNot { it == '\t' || it == '\n' || it == '\r' }.trim { it <= ' ' }
        val u = runCatching { URI(escaped(clean)) }.getOrNull() ?: return null
        return u.takeIf { it.scheme != null }
    }

    /**
     * java.net.URI refuses some characters a browser keeps in an address (`|`, `^`, `{`, `[` in a query, a second `#`);
     * written as %XX they say the same, so such an address still parses. A backslash stays as it is: a browser reads
     * it as a slash in the path, so the address does not parse here and goes nowhere rather than past its folder.
     */
    private fun escaped(s: String): String {
        val auth = s.indexOf("://").takeIf { it >= 0 }?.let { it + 3 }
        val authEnd = auth?.let { a -> s.indexOfAny(charArrayOf('/', '?', '#'), a).let { if (it < 0) s.length else it } } ?: 0
        val out = StringBuilder(s.length)
        var inFragment = false
        for ((i, c) in s.withIndex()) {
            val inHost = auth != null && i in auth until authEnd
            val keep = when {
                c == '%' -> i + 2 < s.length && s[i + 1].isHex() && s[i + 2].isHex()
                c == '#' -> if (inFragment) false else { inFragment = true; true }
                c == '[' || c == ']' -> inHost
                c < ' ' || c == '\u007f' -> false
                else -> c !in " \"<>^`{|}"
            }
            if (keep) out.append(c) else c.toString().toByteArray(Charsets.UTF_8).forEach { out.append('%').append("%02X".format(it.toInt() and 0xff)) }
        }
        return out.toString()
    }

    private fun Char.isHex() = this in '0'..'9' || this in 'a'..'f' || this in 'A'..'F'

    /**
     * The path with its dot segments resolved, as a browser sends it: `%2e` counts as a dot there too, and `..` above
     * the root stays at the root.
     */
    private fun pathOf(u: URI): String? {
        val raw = u.rawPath?.takeIf { it.startsWith("/") } ?: return null
        val dotted = raw.replace(Regex("%2[eE]"), ".")
        var p = runCatching { URI(dotted).normalize().rawPath }.getOrNull() ?: return null
        while (p.startsWith("/../") || p == "/..") p = p.removePrefix("/..").ifEmpty { "/" }
        return p
    }

    /** Scheme, host (any case) and port (the default one when none is written) are the same. */
    private fun sameOrigin(a: URI, b: URI): Boolean {
        val ha = a.host ?: return false
        val hb = b.host ?: return false
        return a.scheme.lowercase() == b.scheme.lowercase() && ha.equals(hb, ignoreCase = true) && portOf(a) == portOf(b)
    }

    private fun portOf(u: URI): Int = if (u.port != -1) u.port else when (u.scheme.lowercase()) {
        "http" -> 80
        "https" -> 443
        else -> -1
    }
}
