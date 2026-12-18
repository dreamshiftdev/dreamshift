package dev.taskdesk.mobile.ui

import android.provider.Settings
import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.scale
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import dev.taskdesk.mobile.R
import dev.taskdesk.mobile.tr
import kotlinx.coroutines.delay

/** Full-screen v0.6.0 rebrand reveal overlay: Taskdesk mark transitions calmly to Dreamshift's Obsidian Corona & serif wordmark. */
@Composable
fun BrandRevealOverlay(onComplete: () -> Unit) {
    val p = LocalPalette.current
    val ctx = LocalContext.current
    val reducedMotion = remember(ctx) {
        runCatching {
            Settings.Global.getFloat(ctx.contentResolver, Settings.Global.ANIMATOR_DURATION_SCALE, 1f) == 0f
        }.getOrDefault(false)
    }
    var phase by remember { mutableIntStateOf(if (reducedMotion) 2 else 0) }
    LaunchedEffect(reducedMotion) {
        if (reducedMotion) return@LaunchedEffect
        delay(750)
        phase = 1
        delay(1050)
        phase = 2
    }

    val ease = remember { CubicBezierEasing(0.22f, 1f, 0.36f, 1f) }
    val oldAlpha by animateFloatAsState(if (phase == 0) 1f else 0f, tween(700, easing = ease), label = "oldAlpha") // i18n-ignore: animation label
    val oldScale by animateFloatAsState(if (phase == 0) 1f else 0.78f, tween(760, easing = ease), label = "oldScale") // i18n-ignore: animation label
    val newAlpha by animateFloatAsState(if (phase >= 1) 1f else 0f, tween(720, easing = ease), label = "newAlpha") // i18n-ignore: animation label
    val newScale by animateFloatAsState(if (phase >= 1) 1f else 0.84f, tween(800, easing = ease), label = "newScale") // i18n-ignore: animation label
    val haloAlpha by animateFloatAsState(when (phase) { 0 -> 0f; 1 -> 0.34f; else -> 0.22f }, tween(860, easing = ease), label = "haloAlpha") // i18n-ignore: animation label
    val copyAlpha by animateFloatAsState(if (phase >= 2) 1f else 0f, tween(520, easing = ease), label = "copyAlpha") // i18n-ignore: animation label

    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(p.bg)
            .safeDrawingPadding()
            .padding(horizontal = 28.dp),
        contentAlignment = Alignment.Center,
    ) {
        Column(
            modifier = Modifier.widthIn(max = 360.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.Center,
        ) {
            Box(modifier = Modifier.size(210.dp), contentAlignment = Alignment.Center) {
                Box(
                    modifier = Modifier
                        .size(210.dp)
                        .clip(CircleShape)
                        .background(
                            Brush.radialGradient(
                                colors = listOf(p.warn.copy(alpha = haloAlpha), Color.Transparent),
                            ),
                        ),
                )
                Image(
                    painter = painterResource(R.drawable.brand_taskdesk),
                    contentDescription = null,
                    modifier = Modifier
                        .size(96.dp)
                        .scale(oldScale)
                        .alpha(oldAlpha)
                        .clip(RoundedCornerShape(22.dp)),
                )
                Image(
                    painter = painterResource(R.drawable.brand_dreamshift),
                    contentDescription = null,
                    modifier = Modifier
                        .size(96.dp)
                        .scale(newScale)
                        .alpha(newAlpha)
                        .clip(RoundedCornerShape(22.dp)),
                )
            }

            Text(
                text = tr("Taskdesk is now"),
                fontSize = 14.sp,
                fontWeight = FontWeight.Medium,
                color = p.inkMuted,
                modifier = Modifier.alpha(newAlpha),
            )
            Spacer(Modifier.height(4.dp))
            Box(contentAlignment = Alignment.Center) {
                Text(
                    text = "Taskdesk", // i18n-ignore: product name
                    fontSize = 34.sp,
                    fontWeight = FontWeight.SemiBold,
                    letterSpacing = (-0.02).em,
                    color = p.ink,
                    modifier = Modifier.graphicsLayer { alpha = oldAlpha },
                )
                Text(
                    text = "Dreamshift", // i18n-ignore: product name
                    fontFamily = FontFamily.Serif,
                    fontSize = 34.sp,
                    fontWeight = FontWeight.SemiBold,
                    letterSpacing = (-0.025).em,
                    color = p.ink,
                    modifier = Modifier.graphicsLayer { alpha = newAlpha },
                )
            }
            Spacer(Modifier.height(12.dp))
            Text(
                text = tr("Same chats, agents, and settings — a new name and mark."),
                fontSize = 15.sp,
                lineHeight = 22.sp,
                color = p.inkMuted,
                textAlign = TextAlign.Center,
                modifier = Modifier.alpha(copyAlpha),
            )
            Spacer(Modifier.height(28.dp))
            Button(
                onClick = onComplete,
                enabled = phase >= 2,
                colors = ButtonDefaults.buttonColors(containerColor = p.action, contentColor = p.onAction),
                modifier = Modifier.alpha(copyAlpha),
            ) {
                Text(tr("Continue to Dreamshift"))
            }
        }
    }
}
