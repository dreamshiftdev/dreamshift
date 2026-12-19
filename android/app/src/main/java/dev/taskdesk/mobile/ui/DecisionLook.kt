package dev.taskdesk.mobile.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import dev.taskdesk.mobile.tr

/*
 * The one look of every card that asks the person something (docs/cards.md "One look for every card", web
 * DecisionLook.tsx): an optional tag ("Approval", "Dreamshift suggests"), the question, its context, one list of rows
 * (options, commands, the passkey page) and the centred foot with "Question or instructions" and Skip. The decision
 * stack (StackCards.kt) is the same look with tiles under the foot. Text is never typed into the card: the foot and "?"
 * point the chat's reply box at the card (ComposerLink, CardTarget).
 */

enum class TagTone { plain, info, warn, lock }

/** The card itself: the stack's surface, line and padding. */
@Composable
fun DecisionCard(modifier: Modifier = Modifier, content: @Composable ColumnScope.() -> Unit) {
    val p = LocalPalette.current
    Column(
        modifier.fillMaxWidth().background(p.surface, RoundedCornerShape(12.dp)).border(1.dp, p.line, RoundedCornerShape(12.dp)).padding(14.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
        content = content,
    )
}

/** The small line above the question that says what kind of card this is: an icon chip and uppercase text. */
@Composable
fun CardTag(text: String, icon: ImageVector? = null, tone: TagTone = TagTone.plain) {
    val p = LocalPalette.current
    val (chip, ink) = when (tone) {
        TagTone.info -> p.info.copy(alpha = 0.14f) to p.info
        TagTone.warn -> p.warn.copy(alpha = 0.16f) to p.warn
        TagTone.lock -> p.surfaceStrong to p.ink
        TagTone.plain -> p.bubble to p.inkMuted
    }
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        if (icon != null) Box(Modifier.size(18.dp).background(chip, RoundedCornerShape(4.dp)), contentAlignment = Alignment.Center) {
            Icon(icon, null, tint = ink, modifier = Modifier.size(12.dp)) // design-lint: allow the 12 dp icon in the 18 dp tag chip, as the web
        }
        Text(
            text.uppercase(), style = MaterialTheme.typography.labelSmall, fontWeight = FontWeight.SemiBold, letterSpacing = 0.5.sp,
            color = if (tone == TagTone.warn) p.warn else p.inkFaint,
        )
    }
}

/** One list of rows with hairlines between them (the stack's option list). */
@Composable
fun DecisionRows(modifier: Modifier = Modifier, content: @Composable ColumnScope.() -> Unit) {
    val p = LocalPalette.current
    Column(modifier.fillMaxWidth().clip(RoundedCornerShape(10.dp)).border(0.5.dp, p.line, RoundedCornerShape(10.dp)), content = content)
}

/** The hairline between two rows. */
@Composable
fun RowLine() {
    Box(Modifier.fillMaxWidth().background(LocalPalette.current.line).heightIn(min = 0.5.dp, max = 0.5.dp))
}

/** One row: the first (primary) one dark like the stack's first option. `trailing` sits beside the tappable part (a
 *  "?", a copy button), so its own tap never picks the row. */
@Composable
fun DecisionRow(
    first: Boolean,
    onClick: () -> Unit,
    enabled: Boolean = true,
    picked: Boolean = false,
    onClickLabel: String? = null,
    leading: (@Composable RowScope.() -> Unit)? = null,
    /** At the end of the tappable part (a command's play icon). */
    end: (@Composable RowScope.() -> Unit)? = null,
    trailing: (@Composable RowScope.() -> Unit)? = null,
    body: @Composable ColumnScope.() -> Unit,
) {
    val p = LocalPalette.current
    Row(
        Modifier.fillMaxWidth().background(if (first) p.ink else if (picked) p.bubble else p.surface),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Row(
            Modifier.weight(1f).clickable(enabled = enabled, onClickLabel = onClickLabel, onClick = onClick)
                .padding(start = if (leading != null) 4.dp else 12.dp, end = if (trailing != null) 0.dp else 12.dp, top = 6.dp, bottom = 6.dp)
                .heightIn(min = 36.dp), // design-lint: allow the stack's row height, the same on every app
            verticalAlignment = Alignment.CenterVertically,
        ) {
            leading?.invoke(this)
            Column(Modifier.weight(1f).padding(vertical = 4.dp), verticalArrangement = Arrangement.spacedBy(2.dp), content = body)
            end?.invoke(this)
        }
        trailing?.invoke(this)
    }
}

/** A row's label and its line under it, in the row's colours (`first`: on the dark row). */
@Composable
fun RowText(label: String, desc: String? = null, first: Boolean = false, enabled: Boolean = true) {
    val p = LocalPalette.current
    Text(label, fontWeight = FontWeight.Medium, color = (if (first) p.onInk else p.ink).let { if (enabled) it else it.copy(alpha = 0.5f) })
    desc?.takeIf { it.isNotBlank() }?.let { Text(it, style = MaterialTheme.typography.bodySmall, color = if (first) p.onInk.copy(alpha = 0.72f) else p.inkMuted) }
}

/** The text colour on a row: light on the dark first row. */
@Composable
fun rowInk(first: Boolean, faint: Boolean = false): Color {
    val p = LocalPalette.current
    return if (first) p.onInk.copy(alpha = if (faint) 0.72f else 1f) else if (faint) p.inkMuted else p.ink
}

/** The centred foot of a single card: the card's own buttons first (`lead`: a done card's Start and Archive), then
 *  Question or instructions (points the reply box at the card; "Write your answer" when the card only wants text) and
 *  Skip. Framed while the reply box writes to this card. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun CardFoot(onInstructions: (() -> Unit)?, onSkip: (() -> Unit)?, answer: Boolean = false, here: Boolean = false, lead: (@Composable () -> Unit)? = null) {
    if (onInstructions == null && onSkip == null && lead == null) return
    val p = LocalPalette.current
    Column(Modifier.fillMaxWidth().padding(top = 2.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        RowLine()
        FlowRow(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.CenterHorizontally), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            lead?.invoke()
            if (onInstructions != null) OutlinedButton(
                onClick = onInstructions,
                modifier = if (here) Modifier.border(1.dp, p.ink, RoundedCornerShape(50)) else Modifier,
            ) {
                Text(if (answer) tr("Write your answer") else tr("Question or instructions"))
            }
            if (onSkip != null) OutlinedButton(onClick = onSkip) { Text(tr("Skip")) }
        }
    }
}
