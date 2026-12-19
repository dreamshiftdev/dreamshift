package dev.taskdesk.mobile.ui

import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.drawscope.clipPath
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp

// Eclipse Rising: the Dreamshift icon in motion, for the screens where the app connects to a server (the same parts as
// web/EclipseMark.tsx and iOS's EclipseMark): an Obsidian sphere rises through a round window, the solar corona opens
// behind it, then breathes. The shimmering line of text under it stays (docs/ui.md "Loading and motion").
// With animations switched off (Settings > Accessibility > Remove animations): the finished picture.

private val Ease = CubicBezierEasing(0.16f, 1f, 0.3f, 1f)

/** [active] false: the sphere stays low and there is no corona (cannot connect). */
@Composable
fun EclipseMark(modifier: Modifier = Modifier, size: Dp = 72.dp, active: Boolean = true) {
    val ctx = LocalContext.current
    val still = remember {
        android.provider.Settings.Global.getFloat(ctx.contentResolver, android.provider.Settings.Global.ANIMATOR_DURATION_SCALE, 1f) == 0f
    }
    var started by remember { mutableStateOf(still || !active) }
    LaunchedEffect(Unit) { started = true }
    val rise by animateFloatAsState(if (started) 1f else 0f, tween(if (still) 0 else 2400, easing = Ease), label = "rise")
    val breathe by rememberInfiniteTransition(label = "breathe").animateFloat(
        0f, if (still || !active) 0f else 1f, infiniteRepeatable(tween(3200, easing = androidx.compose.animation.core.FastOutSlowInEasing), RepeatMode.Reverse), label = "b",
    )
    val desc = tr("Loading…")
    Canvas(modifier.size(size).semantics { contentDescription = desc }) {
        val s = this.size.minDimension
        val c = Offset(s / 2, s / 2)
        val open = if (active) rise else 0f
        val glowR = s * 0.8f * (if (active) 0.35f + 0.65f * open else 0.7f) * (1f + 0.07f * breathe)
        val glowAlpha = if (active) open * (0.95f - 0.17f * breathe) else 0.18f
        // design-lint: allow official Dreamshift corona artwork (web/css/eclipse.css)
        val corona = listOf(Color(0xFFFFF5C4), Color(0xFFFFC24D), Color(0xFFF56E1E), Color(0xFFBA3410), Color(0x004A1109))
        drawCircle(Brush.radialGradient(corona, center = c, radius = glowR), radius = glowR, center = c, alpha = glowAlpha)
        val window = Path().apply { addOval(androidx.compose.ui.geometry.Rect(c, s / 2)) }
        clipPath(window) {
            val d = s * 0.64f
            val dx = if (active) -s * 0.09f - s * 0.18f * (1f - rise) else -s * 0.27f
            val dy = if (active) s * 0.10f + s * 0.67f * (1f - rise) else s * 0.38f
            // design-lint: allow official Dreamshift Obsidian (#090B12)
            drawCircle(Color(0xFF090B12), radius = d / 2, center = Offset(c.x + dx, c.y + dy))
        }
    }
}
