package dev.taskdesk.mobile

import dev.taskdesk.mobile.api.BotArchiveOffer

/** The words and buttons of the archived chats an earlier Bot handover left behind (web Bots.tsx ArchiveTransfers,
 *  ios BotArchives.swift). */
object BotArchives {
    /** The calls a row's buttons make, the main one first. */
    fun actions(o: BotArchiveOffer): List<String> = when (o.state) {
        "available" -> listOf("offer")
        "sent" -> listOf("cancel")
        "incoming" -> listOf("accept", "decline")
        else -> emptyList()
    }

    fun label(o: BotArchiveOffer, action: String): String = when (action) {
        "offer" -> tr("Offer")
        "cancel" -> tr("Take the offer back")
        "accept" -> if (o.count == 1) tr("Take it over") else tr("Take them")
        else -> tr("No")
    }

    fun text(o: BotArchiveOffer, person: String): String {
        val v = arrayOf<Pair<String, Any?>>("person" to person, "n" to o.count, "name" to o.name)
        val one = o.count == 1
        return when (o.state) {
            "sent" -> if (one) tr("Waiting for {person} to take {n} archived chat of {name}.", *v)
                else tr("Waiting for {person} to take {n} archived chats of {name}.", *v)
            "incoming" -> if (one) tr("{person} offers you {n} archived chat of {name}. It stays archived.", *v)
                else tr("{person} offers you {n} archived chats of {name}. They stay archived.", *v)
            else -> if (one) tr("{n} archived chat of {name} is still yours. Offer it to {person}: it stays archived.", *v)
                else tr("{n} archived chats of {name} are still yours. Offer them to {person}: they stay archived.", *v)
        }
    }
}
