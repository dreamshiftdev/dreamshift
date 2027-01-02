package dev.taskdesk.mobile

import java.text.Normalizer

/**
 * Typed text as the app reads it (web/textin.ts, the same rule and cases: web/textin.cases.json, TextInTest). A
 * Chinese, Japanese or Korean keyboard types full-width signs, its own list comma and full stop (、。) and the long
 * vowel mark ー on the minus key. What the person wrote is kept and shown as typed; only a copy is made plain where the
 * app understands text (a code, a command, a number, a trigger).
 */
object TextIn {
    private val LONG_VOWEL_DASH = Regex("(?<=[!-~])ー(?=[!-~])")
    private val NUMBER = Regex("^[+-]?(\\d+(\\.\\d*)?|\\.\\d+)$")
    private val COMMA_GROUP = Regex("^(?:[1-9][0-9]{0,2}(?:,[0-9]{3})+|[1-9][0-9]?(?:,[0-9]{2})+,[0-9]{3})$")
    private val DOT_GROUP = Regex("^[1-9][0-9]{0,2}(?:\\.[0-9]{3})+$")
    private val SINGLE_COMMA = Regex("^(?:[0-9]+,[0-9]*|,[0-9]+)$")
    private val SINGLE_DOT = Regex("^(?:[0-9]+\\.[0-9]*|\\.[0-9]+)$")

    /** The ASCII form for parsing only: NFKC, then 、 as ",", 。 as "." and ー between two ASCII signs as "-". */
    fun plain(s: String): String =
        Normalizer.normalize(s, Normalizer.Form.NFKC)
            .replace('、', ',')
            .replace('。', '.')
            .replace(LONG_VOWEL_DASH, "-")

    /** A number typed in a field ("80", "８０", "１２．５"); null when it is no plain decimal number. */
    fun parseNumber(s: String): Double? {
        val t = plain(s).trim()
        if (!NUMBER.matches(t)) return null
        return t.toDoubleOrNull()
    }

    /** A non-negative amount typed in a budget or spend limit field ("12.50", "12,50", "1,000", "1,250.50", "1.250,50");
     *  null when it is not a valid amount. */
    fun parseAmount(s: String): Double? {
        var t = plain(s).trim()
        if (t.startsWith('$')) t = t.substring(1).trim()
        if (t.isEmpty() || !t.all { it in '0'..'9' || it == '.' || it == ',' }) return null
        val hasDot = '.' in t
        val hasComma = ',' in t
        val norm = when {
            !hasDot && !hasComma -> t
            hasDot && hasComma -> {
                val dot = t.lastIndexOf('.')
                val comma = t.lastIndexOf(',')
                if (dot > comma) {
                    val head = t.substring(0, dot)
                    val tail = t.substring(dot + 1)
                    if (!COMMA_GROUP.matches(head)) return null
                    head.replace(",", "") + if (tail.isEmpty()) "" else ".$tail"
                } else {
                    val head = t.substring(0, comma)
                    val tail = t.substring(comma + 1)
                    if (!DOT_GROUP.matches(head)) return null
                    head.replace(".", "") + if (tail.isEmpty()) "" else ".$tail"
                }
            }
            hasComma -> when {
                COMMA_GROUP.matches(t) -> t.replace(",", "")
                SINGLE_COMMA.matches(t) -> t.replace(',', '.')
                else -> return null
            }
            else -> when {
                SINGLE_DOT.matches(t) -> t
                DOT_GROUP.matches(t) -> t.replace(".", "")
                else -> return null
            }
        }
        return norm.toDoubleOrNull()?.takeIf { it.isFinite() }
    }

    /**
     * Scripts written without spaces between words (Chinese, Japanese, Thai, Lao, Khmer, Burmese), as web/textin.ts
     * UNSPACED. Java's regex knows scripts, not Script_Extensions, so the shared marks ー and 々 are named.
     */
    private val UNSPACED = Regex("[\\p{IsHan}\\p{IsHiragana}\\p{IsKatakana}\\p{IsThai}\\p{IsLao}\\p{IsKhmer}\\p{IsMyanmar}\\u3005\\u30fc]")
    // JavaScript's \s (JsSpace: the ideographic space U+3000 too) or a punctuation sign, as web/textin.ts wordStart.
    private val SPACE_OR_SIGN = Regex("[${JsSpace.CLASS}\\p{P}]")
    private const val NAME = "[\\p{L}\\p{M}\\p{N}\\u200c\\u200d_-]"

    /** Whether text[i] stands at the start of a word: the start, or after a space, a punctuation sign or a letter of a
     *  script without spaces. */
    fun wordStart(text: String, i: Int): Boolean {
        if (i <= 0) return true
        val cp = Character.codePointBefore(text, i)
        val prev = String(Character.toChars(cp))
        return SPACE_OR_SIGN.matches(prev) || UNSPACED.matches(prev)
    }

    data class Trigger(val start: Int, val query: String)

    /** A trigger sign ("@" for a folder, ";" for a snippet, also "＠" and "；") typed right before `caret` at the start
     *  of a word, with up to `max` name letters after it; null otherwise. */
    fun triggerAt(text: String, caret: Int, sign: String, max: Int = 40): Trigger? {
        val before = text.substring(0, caret)
        val query = if (max > 0) Regex("$NAME{0,$max}$").find(before)?.value.orEmpty() else ""
        val start = caret - query.length - 1
        if (start < 0 || plain(before.substring(start, start + 1)) != sign || !wordStart(before, start)) return null
        return Trigger(start, query)
    }

    /** The reply box's text as a command draft (web/textin.ts slashDraft): when it starts with a slash as any keyboard
     *  types it ("/", "／", or "・" and "、" before an ASCII name or nothing yet), the text with "/" there and the name
     *  plain; else null. */
    fun slashDraft(draft: String): String? {
        val head = draft.takeWhile { !it.isWhitespace() }
        if (head.isEmpty()) return null
        val signLen = Character.charCount(head.codePointAt(0))
        val sign = head.substring(0, signLen)
        val name = plain(head.substring(signLen))
        val lead = plain(sign)
        val ascii = name.all { it in '!'..'~' }
        if (lead == "/" || ((lead == "・" || sign == "、") && ascii)) return "/" + name + draft.substring(head.length)
        return null
    }
}
