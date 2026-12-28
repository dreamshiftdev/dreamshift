package dev.taskdesk.mobile.vault

import android.app.Activity
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.os.Build
import androidx.activity.result.ActivityResultLauncher
import androidx.annotation.VisibleForTesting
import androidx.core.content.ContextCompat
import com.google.android.gms.auth.api.phone.SmsRetriever
import com.google.android.gms.common.api.CommonStatusCodes
import com.google.android.gms.common.api.Status
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive

/**
 * The code inside an SMS, and which words name a sign-in code (ios SMSCode; both run web/sms.cases.json). The words and
 * currency codes are data, web/sms.words.json (the app's asset, [init]; the unit tests read it from their resources),
 * never this source; without the file nothing is found, like on the iPhone.
 *
 * The rule reads the text with every decimal digit of any script as 0–9, every space or line break as one space and a
 * word break inside glued words ("smsTAN", "OTPInput"); in an SMS a veto word ("promo code") and the code word right
 * after it are left out. A candidate is 4–8 digits (also "123 456" / "123-456") that is no date, time, decimal, phone
 * number, percentage, number after # or masked card or account end (XX4321, **** 4321), and no amount (next to a
 * currency sign or a currency code: 1500 HNL, INR 1500). Each code word takes the candidate nearest to it, before or
 * after (after on a tie); the first such candidate wins (one right before a colon only when no other was taken), else
 * one right after a colon, else the first one. One right before a colon ("Order 123456:") counts only when a code word
 * took it.
 */
object SmsCode {
    private const val NUM = """(\d{3,4}[ -]\d{3,4}|\d{4,8})"""
    private val number = Regex(
        """(?<![\d+#№])(?<!\d[ -])(?<!\d[.,:/])(?<!\p{Sc})(?<!\p{Sc} )(?<![xX*•]{2})(?<![xX*•]{2} )""" + NUM +
            """(?!\d)(?![ -]\d)(?![.,:/]\d)(?! ?[%\p{Sc}])""",
    )
    private val codeBefore = Regex("""(?<!\p{L})(\p{Lu}{3}) ?$""")
    private val codeAfter = Regex("""^ ?(\p{Lu}{3})(?!\p{L})""")
    private val space = Regex("""[\t\n\x0B\f\r\x{85}\p{Z}]+""")
    private val acronym = Regex("""(\p{Lu})(\p{Lu}\p{Ll}{2})""")
    private val camel = Regex("""(\p{Ll})(\p{Lu})""")

    private class Words(val field: Regex, val sms: Regex, val veto: Regex, val mask: Regex, val currencies: Set<String>)
    private var source: () -> String? = { SmsCode::class.java.classLoader?.getResourceAsStream("sms.words.json")?.use { it.bufferedReader().readText() } }
    @Volatile private var words: Words? = null

    /** At app start: the word list from the app's assets (app/build.gradle.kts `demoAssets` copies it there). */
    fun init(ctx: Context) {
        val app = ctx.applicationContext
        synchronized(this) { source = { app.assets.open("sms.words.json").use { it.bufferedReader().readText() } }; words = null }
    }

    private fun words(): Words? = words ?: synchronized(this) {
        words ?: runCatching {
            val o = Json.parseToJsonElement(source()!!).jsonObject
            fun list(key: String) = o[key]!!.jsonArray.map { it.jsonPrimitive.content }
            fun re(p: String) = Regex(p, RegexOption.IGNORE_CASE)
            val sms = pattern(list("code") + list("smsCode"))
            Words(re(pattern(list("code"))), re(sms), re(pattern(list("veto"))), re(pattern(list("veto")) + """(?:[^\p{L}\p{N}]{0,3}""" + sms + ")?"), list("currencies").toSet())
        }.getOrNull()?.also { words = it }
    }

    /** A list of the word file as one pattern: whole words, `*` any letters, a space up to three other characters. */
    private fun pattern(list: List<String>) = list.joinToString("|", """(?<!\p{L})(?:""", """)(?!\p{L})""") { e ->
        e.map { c -> when (c) { '*' -> """\p{L}*"""; ' ' -> """[^\p{L}\p{N}]{0,3}"""; else -> c.toString() } }.joinToString("")
    }

    /** Every decimal digit of any script as 0–9. */
    private fun digits(s: String) = buildString {
        s.codePoints().forEach { c -> if (Character.getType(c) == Character.DECIMAL_DIGIT_NUMBER.toInt()) append('0' + Character.digit(c, 10)) else appendCodePoint(c) }
    }

    private fun read(text: String) = camel.replace(acronym.replace(digits(text).replace(space, " ").trim(' '), "$1 $2"), "$1 $2")

    /** A field's words (its label, name, id, hint) name a sign-in code: a code word and no veto word. */
    fun names(label: String): Boolean = words()?.let { w -> read(label).let { w.field.containsMatchIn(it) && !w.veto.containsMatchIn(it) } } == true

    /** A field's words name a code that is no sign-in code (a promo code, a captcha, a postal code). */
    fun vetoed(label: String): Boolean = words()?.veto?.containsMatchIn(read(label)) == true

    private class Num(val code: String, val start: Int, val end: Int, val colon: Int)

    fun extract(text: String): String? {
        val w = words() ?: return null
        val t = w.mask.replace(read(text), ";")
        val nums = number.findAll(t).mapNotNull { m ->
            val c = clean(m.groupValues[1])
            val before = t.substring(0, m.range.first)
            val after = t.substring(m.range.last + 1)
            val amount = listOfNotNull(codeBefore.find(before), codeAfter.find(after)).any { it.groupValues[1] in w.currencies }
            // 2: right after a colon, 0: right before one, 1: else.
            val colon = if (before.trimEnd(' ').endsWith(":")) 2 else if (after.trimStart(' ').startsWith(":")) 0 else 1
            if (c.length !in 4..8 || amount) null else Num(c, m.range.first, m.range.last + 1, colon)
        }.toList()
        val taken = mutableSetOf<Int>()
        for (k in w.sms.findAll(t)) {
            val a = nums.indexOfFirst { it.start > k.range.last }
            val b = nums.indexOfLast { it.end <= k.range.first }
            val toA = if (a < 0) Int.MAX_VALUE else nums[a].start - k.range.last - 1
            val toB = if (b < 0) Int.MAX_VALUE else k.range.first - nums[b].end
            if (a >= 0 && toA <= toB) taken += a else if (b >= 0) taken += b
        }
        var best: String? = null
        var top = 0
        nums.forEachIndexed { i, n ->
            val score = if (i !in taken) n.colon else if (n.colon == 0) 3 else 4
            if (score > top) { best = n.code; top = score }
        }
        return best
    }

    /** A code as typed or found: its letters and digits (0–9). */
    fun clean(s: String) = buildString { digits(s).codePoints().forEach { if (Character.isLetter(it) || it in '0'.code..'9'.code) appendCodePoint(it) } }
}

/** A code from an SMS the person let the app read (SMS User Consent), on this phone only, for 10 minutes. */
data class KeptCode(val code: String, val sender: String?, val at: Long, val snippet: String? = null)

/**
 * SMS codes for agents (server/smscode.ts, tool `sms_code`). Android has no Shortcuts automation, but Google Play
 * services' SMS User Consent API: while a request for a code is open and the app is in front, it listens for the
 * next SMS (5 minutes); when one comes, Android asks the person once whether Dreamshift may read that one message.
 * Only on Allow does the app see it, keeps the code here (never on disk) and puts it into the request's field; it goes
 * to Dreamshift only with the approval (`/api/vault/sms/<id>/approve`). Without Play services the field is typed.
 */
object SmsConsent {
    private const val KEEP_MS = 10 * 60_000L
    val kept = MutableStateFlow<List<KeptCode>>(emptyList())
    private var receiver: BroadcastReceiver? = null
    private var activeLauncher: ActivityResultLauncher<Intent>? = null
    private var listeningUntil = 0L

    private val firstSeen = mutableMapOf<String, Long>()
    /** When this phone first showed the request (its own clock, never the server's). */
    @Synchronized fun seen(id: String): Long = firstSeen.getOrPut(id) { System.currentTimeMillis() }

    /** The newest code that came after the request showed here: an older SMS (another bank's TAN) never fills it. */
    fun newest(after: Long, now: Long = System.currentTimeMillis()): KeptCode? =
        kept.value.filter { now - it.at < KEEP_MS && it.at >= after }.maxByOrNull { it.at }

    fun remove(code: String) { kept.value = kept.value.filter { it.code != code } }

    /** Binds the active Activity's consent launcher so a recreated Activity receives incoming consent prompts. */
    fun attach(launcher: ActivityResultLauncher<Intent>) {
        activeLauncher = launcher
    }

    /** Clears the launcher when its Activity is destroyed so the Activity is not retained. */
    fun detach(launcher: ActivityResultLauncher<Intent>) {
        if (activeLauncher === launcher) activeLauncher = null
    }

    /** Listens for the next SMS (Android asks before the app may read it). Safe to call again while it listens. */
    fun listen(ctx: Context) {
        val now = System.currentTimeMillis()
        if (now < listeningUntil) return
        val app = ctx.applicationContext
        runCatching {
            SmsRetriever.getClient(app).startSmsUserConsent(null)
            listeningUntil = now + 4 * 60_000L
            if (receiver == null) {
                val r = object : BroadcastReceiver() {
                    override fun onReceive(c: Context, intent: Intent) {
                        if (intent.action != SmsRetriever.SMS_RETRIEVED_ACTION) return
                        listeningUntil = 0L
                        val extras = intent.extras ?: return
                        @Suppress("DEPRECATION") val status = extras.get(SmsRetriever.EXTRA_STATUS) as? Status ?: return
                        if (status.statusCode != CommonStatusCodes.SUCCESS) return
                        @Suppress("DEPRECATION") val consent = extras.getParcelable<Intent>(SmsRetriever.EXTRA_CONSENT_INTENT) ?: return
                        // Only Play services' own consent screen (never an intent another app could slip in).
                        val target = consent.resolveActivity(c.packageManager)
                        if (target == null || target.packageName != "com.google.android.gms") return
                        consent.flags = consent.flags and (Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION).inv()
                        activeLauncher?.let { runCatching { it.launch(consent) } }
                    }
                }
                ContextCompat.registerReceiver(app, r, IntentFilter(SmsRetriever.SMS_RETRIEVED_ACTION), SmsRetriever.SEND_PERMISSION, null, ContextCompat.RECEIVER_EXPORTED)
                receiver = r
            }
        }
    }

    /** The consent screen's answer: the one message the person allowed. */
    fun result(resultCode: Int, data: Intent?) {
        if (resultCode != Activity.RESULT_OK) return
        val message = data?.getStringExtra(SmsRetriever.EXTRA_SMS_MESSAGE) ?: return
        val code = SmsCode.extract(message) ?: return
        val now = System.currentTimeMillis()
        // The start of the message stands in for the sender (the consent API does not give it).
        val snippet = message.replace(Regex("\\s+"), " ").trim().take(70)
        kept.value = (listOf(KeptCode(code, null, now, snippet)) + kept.value.filter { now - it.at < KEEP_MS }).take(5)
    }

    /** Play services can listen on this phone. */
    fun available(ctx: Context): Boolean = Build.VERSION.SDK_INT >= 28 &&
        runCatching { ctx.packageManager.getPackageInfo("com.google.android.gms", 0); true }.getOrDefault(false)

    @VisibleForTesting
    internal fun reset(ctx: Context) {
        receiver?.let { runCatching { ctx.applicationContext.unregisterReceiver(it) } }
        receiver = null
        activeLauncher = null
        listeningUntil = 0L
    }
}
