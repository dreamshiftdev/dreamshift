package dev.taskdesk.mobile

/**
 * Card parts: how a card's markdown turns into controls (web/cardparts.ts): a line that is only one link is a link row
 * with Open, a numbered list is steps, a quote that starts with [!WARNING] (NOTE, TIP, IMPORTANT, CAUTION) is a
 * callout, any other quote a text with Copy; `fields` is a small form. The same rules as the web and the iPhone: all
 * three run the cases of web/cardparts.cases.json (CardPartsTest).
 */
object CardParts {
    data class LinkLine(val url: String, val label: String)

    // A bare link ends where every link finder ends it (UrlFind, web/urlfind.ts): only a link when nothing is cut off.
    private val URL_IN = UrlFind.char("""<>`()\[\]""")
    private val BARE = Regex("""^(https?://(?:$URL_IN|\($URL_IN*\)){1,2000})$""")
    private val ANGLE = Regex("^<(https?://[^\\s<>`]{1,2000})>$")
    private val MDLINK = Regex("^\\[([^\\]\\n`]{1,160})\\]\\((https?://(?:[^\\s<>`()]|\\([^\\s<>`()]*\\)){1,2000})\\)$")
    private val ALERT = Regex("^\\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\\][ \\t]*(?:\\n|$)", RegexOption.IGNORE_CASE)

    /** The link row of one line's markdown (only one link, nothing else), or null. */
    fun linkLine(src: String): LinkLine? {
        val s = src.trim()
        BARE.find(s)?.groupValues?.get(1)?.let { if (UrlFind.end(it) == it) return LinkLine(it, "") }
        ANGLE.find(s)?.let { return LinkLine(it.groupValues[1], "") }
        MDLINK.find(s)?.let { m ->
            val label = m.groupValues[1].trim()
            return LinkLine(m.groupValues[2], if (label == m.groupValues[2]) "" else label)
        }
        return null
    }

    private fun hostOf(url: String): String? = runCatching { java.net.URI(url).host }.getOrNull()

    /** Host and path under a link row's label, without "www." and the query. */
    fun linkPlace(url: String): String {
        val u = runCatching { java.net.URI(url) }.getOrNull() ?: return url
        val host = u.host ?: return url
        var path = u.path.orEmpty()
        if (path == "/") path = "" else if (path.endsWith("/")) path = path.dropLast(1)
        return host.removePrefix("www.") + path
    }

    /** Second-level labels that are part of a country's suffix (co.uk, com.au, ac.jp), not a site's name; the same
     *  list as the web and the iPhone. A short name alone is not enough: web.de, gmx.de and x.ai are sites. */
    private val suffixSecond = setOf("ac", "co", "com", "edu", "gob", "gov", "ltd", "mil", "ne", "net", "nhs", "or", "org", "plc", "sch")

    /** The site's own name: "stripe" for dashboard.stripe.com, "bbc" for www.bbc.co.uk, "gmx" for mail.gmx.de. */
    fun siteOf(url: String): String {
        val host = hostOf(url)?.removePrefix("www.") ?: return ""
        val parts = host.split('.')
        if (parts.size < 2 || parts.last().all { it.isDigit() }) return host
        val i = if (parts.size >= 3 && parts[parts.size - 2] in suffixSecond && parts.last().length == 2) parts.size - 3 else parts.size - 2
        return parts[i]
    }

    /** The label a link row shows: the link's own, else the site's name ("Stripe"). */
    fun rowLabel(line: LinkLine): String {
        if (line.label.isNotEmpty()) return line.label
        val site = siteOf(line.url)
        if (site.isEmpty()) return linkPlace(line.url)
        return if (site.first().isLetter() && '.' !in site) site.replaceFirstChar { it.uppercase() } else site
    }

    /** A quote's callout kind ("warning", …; its first line is "[!WARNING]") and the text after it, or null. */
    fun calloutOf(text: String): Pair<String, String>? {
        val t = text.trimStart()
        val m = ALERT.find(t) ?: return null
        return m.groupValues[1].lowercase() to t.substring(m.value.length).trim()
    }

    /** The message a card's form sends: one "label: value" line per field (several lines indented below the label). */
    fun fieldsReply(labels: List<String>, values: List<String>): String = labels.mapIndexed { i, label ->
        val v = values.getOrNull(i).orEmpty().trim()
        when {
            v.isEmpty() -> "$label: (left empty)"
            '\n' in v -> "$label:\n" + v.split('\n').joinToString("\n") { "  $it" }
            else -> "$label: $v"
        }
    }.joinToString("\n")

    /** Dictated words come in at the end of what a form field holds (web voicetext.ts appendSaid). */
    fun appendSaid(saved: String, said: String): String = if (saved.isBlank()) said.trim() else saved.trimEnd() + " " + said.trim()

    /** An option's reply with the form's filled values in front (web cardparts.ts replyWithFields): a pick sends what
     *  was typed into the fields too. */
    fun replyWithFields(labels: List<String>, values: List<String>, reply: String): String {
        val filled = labels.indices.filter { values.getOrNull(it).orEmpty().isNotBlank() }
        if (filled.isEmpty()) return reply
        return fieldsReply(filled.map { labels[it] }, filled.map { values[it] }) + "\n" + reply
    }

        private val QUOTE_PREFIX = Regex("^(?:>\\s*)+")
    private val LIST_PREFIX = Regex("^(?:[-*+•]|\\d{1,3}[.)])\\s+")

    /** URLs already shown as link rows in a card's markdown (trailing slash stripped), so link chips do not repeat them. */
    fun linkRowUrls(vararg texts: String?): Set<String> {
        val out = linkedSetOf<String>()
        for (t in texts) {
            if (t.isNullOrEmpty()) continue
            var fence = false
            for (raw in t.replace("\r\n", "\n").split('\n')) {
                val s = raw.trim()
                if (s.startsWith("```") || s.startsWith("~~~")) { fence = !fence; continue }
                if (fence) continue
                val line = s.replace(QUOTE_PREFIX, "").replace(LIST_PREFIX, "")
                linkLine(line)?.let { out += it.url.removeSuffix("/") }
            }
        }
        return out
    }

    /** In a line of a quote: a code span, a link's address (a title or `<…>` too), `<url>`, a bare address (it ends at
     *  punctuation outside ASCII, `urlChar` of web/urlfind.ts), an escaped sign (web/cardparts.ts `QUOTE_PARTS`). The
     *  spaces around an address are the web's `\s` (Java's leaves out the no-break and other Unicode spaces); a link's
     *  address and title are split by ASCII spaces only, as in CommonMark. Last: what looks like a link but is none (a
     *  space in the address, an open title) is kept as written. */
    private val QUOTE_PARTS = Regex("""(`[^`\n]*`)|!?\[(?:[^\[\]`\n]|`[^`\n]*`)*\]\([ \t\n]*(?:<([^<>\n]*)>|((?:[^()\x00-\x20]|\([^()\x00-\x20]*\))*))(?:[ \t\n]+(?:"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|\([^()\n]*\)))?[ \t\n]*\)|<(https?://[^\s\p{Z}\uFEFF<>`]+)>|((?:https?://|www\.)(?:(?![\s\p{Z}\uFEFF<>`])(?:[!-~]|\P{P}))+)|\\([!-/:-@\[-`{-~])|(!?\[(?:[^\[\]`\n]|`[^`\n]*`)*\]\((?:[^()\n]|\([^()\n]*\))*\))""")
    /** A fence: its indent, then ``` (with no backtick after it on the line, that is a code span) or ~~~. */
    private val FENCE = Regex("""^([ \t]*)(?:(`{3,})(?![^\n]*`)|(~{3,}))""")
    /** A list's mark and the spaces or tabs after it (a no-break space is text). */
    private val LIST_MARK = Regex("""^([ \t]*)(?:[*+-]|(\d{1,9}[.)]))[ \t]+""")
    private val HELD = Regex("\u0001(\\d+)\u0001")
    private val HOST_APOSTROPHE = Regex("""^([a-z][A-Za-z0-9_+.-]*://[^/?#']*)'.*$""", setOf(RegexOption.IGNORE_CASE, RegexOption.DOT_MATCHES_ALL))

    /** A bare address in Markdown without the signs after it that are not part of it (web/urlfind.ts `urlEnd`, its
     *  Markdown form): `.,;:!?`, a quote, `*`, a backtick, `_`, `~`, a `)` or `]` without its opening one, and an
     *  apostrophe right after the host with all after it. */
    fun linkEnd(address: String): String {
        var url = address.replace(HOST_APOSTROPHE, "$1")
        while (url.isNotEmpty()) {
            val last = url.last()
            url = when {
                last in ".,;:!?'\"*`_~" -> url.dropLast(1)
                last == ')' && url.count { it == '(' } < url.count { it == ')' } -> url.dropLast(1)
                last == ']' && url.count { it == '[' } < url.count { it == ']' } -> url.dropLast(1)
                else -> return url
            }
        }
        return url
    }

    /** What Copy on a card's quote (a text to send) writes, from its Markdown: each line as it reads (`Cards.noMarks`),
     *  every link as its whole address (a bare one ends as in the chat, `linkEnd`), a list item with its mark and indent
     *  and a code block's lines as written (web/cardparts.ts `quoteCopy`, the "quoteCopy" cases of
     *  web/cardparts.cases.json). An address or an escaped sign waits as \u0001<n>\u0001 while the marks go. */
    fun quoteCopy(md: String): String {
        var open = ""
        // Where the last list item's text starts: a fence may be indented that far (and 3 more), as under a list item.
        var item = 0
        val lines = mutableListOf<String>()
        for (line in md.split('\n')) {
            val m = FENCE.find(line)
            val f = m?.let { it.groups[2]?.value ?: it.groups[3]?.value }
            if (open.isNotEmpty()) {
                if (f != null && f[0] == open[0] && f.length >= open.length && line.trim().length == f.length) open = "" else lines.add(line)
                continue
            }
            if (m != null && f != null && m.groupValues[1].length <= item + 3) { open = f; continue }
            val list = LIST_MARK.find(line)
            if (list != null) item = list.value.length
            else if (line.isNotBlank() && line.length - line.trimStart(' ', '\t').length < item) item = 0
            val rest = if (list != null) line.substring(list.range.last + 1) else line
            val held = mutableListOf<String>()
            fun hold(s: String): String { held.add(s); return "\u0001${held.size - 1}\u0001" }
            val marked = QUOTE_PARTS.replace(rest) { m ->
                val g = m.groups
                g[1]?.value ?: g[7]?.let { hold(m.value) } ?: g[6]?.value?.let { hold(it) } ?: g[5]?.value?.let { bare -> linkEnd(bare).let { hold(it) + bare.substring(it.length) } }
                    ?: hold(g[2]?.value ?: g[3]?.value ?: g[4]?.value.orEmpty())
            }
            val text = HELD.replace(Cards.noMarks(marked).trim()) { held.getOrNull(it.groupValues[1].toInt()) ?: it.value }
            lines.add(if (list != null) "${list.groupValues[1]}${list.groups[2]?.value ?: "-"} $text" else text)
        }
        // Only empty lines go at the ends: a code line keeps its indent.
        return lines.joinToString("\n").replace(EDGE_LINES, "")
    }

    private val EDGE_LINES = Regex("""^(?:[ \t]*\n)+|(?:\n[ \t]*)+$""")

    /** A card's quote that starts at `lines[at]` (a line starting with `>`): its Markdown, each line without its `>` and
     *  one space after it (a tab right after it: the rest of its stop of 4, as marked does on the web), and the index after it. */
    fun quoteAt(lines: List<String>, at: Int): Pair<String, Int> {
        var i = at
        val q = mutableListOf<String>()
        while (i < lines.size && lines[i].trimStart().startsWith(">")) {
            val line = lines[i++]
            var col = 0
            var k = 0
            while (line[k] != '>') { col = if (line[k] == '\t') col + 4 - col % 4 else col + 1; k++ }
            col++
            k++
            // One space after `>` goes; a tab there leaves the rest of its stop.
            val lead = when (line.getOrNull(k)) {
                ' ' -> { k++; "" }
                '\t' -> { k++; " ".repeat(3 - col % 4) }
                else -> ""
            }
            q += lead + line.substring(k)
        }
        return q.joinToString("\n") to i
    }

    /** The Markdown of each quote in `md`, one after the other (`quoteAt`; the "quoteSources" cases). */
    fun quoteSources(md: String): List<String> {
        val lines = md.split('\n')
        val out = mutableListOf<String>()
        var i = 0
        while (i < lines.size) {
            if (lines[i].trimStart().startsWith(">")) { val (q, next) = quoteAt(lines, i); out += q; i = next } else i++
        }
        return out
    }

    /** Links not already shown as link rows in the card's own text. */
    fun <T> extraLinks(links: List<T>, urlOf: (T) -> String, vararg texts: String?): List<T> {
        if (links.isEmpty()) return links
        val shown = linkRowUrls(*texts)
        return if (shown.isEmpty()) links else links.filter { urlOf(it).removeSuffix("/") !in shown }
    }
}
