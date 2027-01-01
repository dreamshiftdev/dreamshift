package dev.taskdesk.mobile

/**
 * What a yes to a connector request allows (web/grantscope.ts): the approval is per chat, account and mode for its
 * minutes, so it covers every later call of that kind, not only the call that asked. Shown on the request, with the
 * asking call's fields below it as an example. The same cases as the web and the iPhone: web/grantscope.cases.json
 * (GrantScopeTest); change the three together.
 */
object GrantScope {
    /** The key and values for tr(): writing (which also reads) or reading only. */
    fun of(mode: String?, account: String, minutes: Int): Pair<String, Array<Pair<String, Any?>>> =
        (if (mode == "write") "Allows all writes of this chat to {account} for {n} min" else "Allows all reads of this chat from {account} for {n} min") to
            arrayOf("account" to account, "n" to minutes)

    /** The line in the app's language. */
    fun text(mode: String?, account: String, minutes: Int): String {
        val (key, vars) = of(mode, account, minutes)
        return tr(key, *vars)
    }
}
