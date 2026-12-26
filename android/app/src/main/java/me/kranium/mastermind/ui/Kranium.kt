package me.kranium.mastermind.ui

// Task 3.10 (v0.23.0) — Kranium UI kit.
// Hand-built components on Box/Canvas/Modifier only: no Material Button,
// Switch, Slider, AlertDialog, TextField or Chip. The look is subtle
// glassmorphism for the dark palettes (phonebox / amoled / depth) and soft
// neumorphic cards for the light palette, chosen by the palette's `neo` flag.
// Android 10 works: everything is gradients + borders, no RenderEffect.

import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.animateDpAsState
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectHorizontalDragGestures
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.BlurredEdgeTreatment
import androidx.compose.ui.draw.blur
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import android.os.Build
import java.util.Locale

// --- palette tokens (moved here in v0.23.0 so the kit owns the look) --------

data class ThemePalette(
    val id: String,
    val name: String,
    val blurb: String,
    val bg: Color,
    val card: Color,
    val border: Color,
    val track: Color,
    val text: Color,
    val muted: Color,
    val accent: Color,
    val cpu: Color,
    val ram: Color,
    val net: Color,
    val disk: Color,
    val green: Color,
    val amber: Color,
    val isLight: Boolean = false,
    val onAccent: Color = Color(0xFFFFFFFF),
    val gradientTop: Color? = null,
    val gradientBottom: Color? = null,
    val glass: Boolean = false,
    val neo: Boolean = false,
    // Task 3.12 (v0.25.0): full token model from the hub (GET /themes).
    val glowA: Color = accent,
    val glowB: Color = net,
    val cardTint: Int = 6,
    val blur: Int = 70,
    val radius: Int = 24,
    val glassAmt: Int = 65,
    val shadow: String = if (neo) "neumorph" else "soft",
)

/** The hub's token schema (GET /themes). Every colour is #rrggbb; ints are
 *  cardTint 0..100, blur 0..80, radius 4..32, glass 0..100; shadow is
 *  soft|none|neumorph. A ThemePalette is built from these — built-ins and
 *  custom themes go through the same path. */
data class ThemeTokens(
    val bg: String, val glowA: String, val glowB: String, val card: String,
    val cardTint: Int, val border: String, val text: String, val muted: String,
    val accent: String, val cpu: String, val ram: String, val net: String,
    val disk: String, val blur: Int, val radius: Int, val glass: Int, val shadow: String,
) {
    fun toPalette(id: String, name: String, blurb: String): ThemePalette {
        val bgC = tokenHex(bg)
        val light = (0.299f * bgC.red + 0.587f * bgC.green + 0.114f * bgC.blue) > 0.6f
        val neo = shadow == "neumorph"
        return ThemePalette(
            id = id, name = name, blurb = blurb,
            bg = bgC, card = tokenHex(card), border = tokenHex(border), track = tokenHex(card),
            text = tokenHex(text), muted = tokenHex(muted), accent = tokenHex(accent),
            cpu = tokenHex(cpu), ram = tokenHex(ram), net = tokenHex(net), disk = tokenHex(disk),
            green = if (light) Color(0xFF16A34A) else Color(0xFF6EE7A0),
            amber = if (light) Color(0xFFB45309) else Color(0xFFFFB454),
            isLight = light,
            onAccent = Color(0xFFFFFFFF),
            glass = !neo && glass > 0, neo = neo,
            glowA = tokenHex(glowA), glowB = tokenHex(glowB),
            cardTint = cardTint.coerceIn(0, 100), blur = blur.coerceIn(0, 80),
            radius = radius.coerceIn(4, 32), glassAmt = glass.coerceIn(0, 100),
            shadow = shadow,
        )
    }

    companion object {
        fun parse(o: org.json.JSONObject?): ThemeTokens? {
            if (o == null) return null
            return try {
                ThemeTokens(
                    bg = o.getString("bg"), glowA = o.getString("glowA"),
                    glowB = o.getString("glowB"), card = o.getString("card"),
                    cardTint = o.getInt("cardTint"), border = o.getString("border"),
                    text = o.getString("text"), muted = o.getString("muted"),
                    accent = o.getString("accent"), cpu = o.getString("cpu"),
                    ram = o.getString("ram"), net = o.getString("net"),
                    disk = o.getString("disk"), blur = o.getInt("blur"),
                    radius = o.getInt("radius"), glass = o.getInt("glass"),
                    shadow = o.getString("shadow"),
                )
            } catch (_: Exception) {
                null
            }
        }
    }
}

private fun tokenHex(s: String): Color = try {
    Color(0xFF000000L or s.removePrefix("#").toLong(16))
} catch (_: Exception) {
    Color(0xFF0B100E)
}

object ThemePalettes {
    private fun pal(id: String, name: String, blurb: String, t: ThemeTokens) =
        t.toPalette(id, name, blurb)

    // PhoneBox — near-black green-tinted bg, hot pink accent, glass cards.
    val phonebox = pal("phonebox", "PhoneBox", "Near-black, hot pink", ThemeTokens(
        "#0B100E", "#FF4D8F", "#3DD6C6", "#161C19", 6, "#232B26", "#FFFFFF", "#8B938F",
        "#FF4D8F", "#FF4D8F", "#B79CFF", "#3DD6C6", "#A9C7FF", 70, 24, 65, "soft",
    ))
    // AMOLED — pure black, true-black cards, same pink accent, glass cards.
    val amoled = pal("amoled", "AMOLED", "True black, battery saver", ThemeTokens(
        "#000000", "#FF4D8F", "#3DD6C6", "#0A0A0A", 4, "#1E1E1E", "#FFFFFF", "#9A9AA0",
        "#FF4D8F", "#FF4D8F", "#B79CFF", "#3DD6C6", "#A9C7FF", 60, 24, 60, "soft",
    ))
    // Neumorphism — light soft-surface theme, blue accent, neumorph shadows.
    val neumorphism = pal("neumorphism", "Neumorphism", "Soft light, blue accent", ThemeTokens(
        "#E6E9EF", "#3B82F6", "#7C3AED", "#E6E9EF", 100, "#FFFFFF", "#2A2F36", "#5F6673",
        "#3B82F6", "#3B82F6", "#7C3AED", "#0D9488", "#2563EB", 0, 24, 0, "neumorph",
    ))
    // Depth — deep navy, cyan accent, glass cards.
    val depth = pal("depth", "Depth", "Navy, glass cards", ThemeTokens(
        "#0A1224", "#22D3EE", "#A78BFA", "#0F1B33", 12, "#2A3A5C", "#F8FAFC", "#94A3B8",
        "#22D3EE", "#22D3EE", "#A78BFA", "#34D399", "#60A5FA", 70, 24, 70, "soft",
    ))
    val builtins = listOf(phonebox, amoled, neumorphism, depth)

    // Custom themes from GET /themes (ids are "custom:<slug>"). Snapshot state
    // so byId()/all read in composition recompose when the list loads.
    private val customState = mutableStateListOf<ThemePalette>()
    val custom: List<ThemePalette> get() = customState
    val all: List<ThemePalette> get() = builtins + customState
    fun setCustom(list: List<ThemePalette>) {
        customState.clear()
        customState.addAll(list)
    }
    fun byId(id: String?): ThemePalette = all.firstOrNull { it.id == id } ?: phonebox
}

object Pb {
    private var pal by mutableStateOf(ThemePalettes.phonebox)
    fun apply(p: ThemePalette) { pal = p }
    val Palette get() = pal
    val Bg get() = pal.bg
    val Card get() = pal.card
    val Border get() = pal.border
    val Track get() = pal.track
    val Muted get() = pal.muted
    val Text get() = pal.text
    val Pink get() = pal.accent
    val Teal get() = pal.net
    val Green get() = pal.green
    val Lavender get() = pal.ram
    val Amber get() = pal.amber
    val Blue get() = pal.disk
    val OnAccent get() = pal.onAccent
    val Neo get() = pal.neo
    val Glass get() = pal.glass
    val IsLight get() = pal.isLight
}

// --- surface ----------------------------------------------------------------

/** Deep-blur backdrop: vivid soft colour blobs (accent, secondary, a third
 *  hue from the palette, alpha 0.22–0.30, huge radii) drawn on a Canvas and
 *  then blurred hard. On API 31+ Modifier.blur is a real RenderEffect
 *  (BlurEffect under the hood); on API < 31 it is a no-op, so the same blobs
 *  are drawn as wide-stop radial gradients — soft edges, no blur cost, and
 *  the frosted cards still read because the blobs bleed through them. */
@Composable
fun BlurredBackdrop(
    modifier: Modifier = Modifier,
    blobAlpha: Float = 1f,
) {
    val pal = Pb.Palette
    if (pal.isLight) {
        Box(modifier.background(pal.bg))
        return
    }
    val api31 = Build.VERSION.SDK_INT >= 31
    val strength = pal.blur.coerceIn(0, 80).dp
    // Third hue: ram (lavender) reads as a distinct warm/cool counterpoint in
    // every dark palette; depth's ram is violet, phonebox's is lavender.
    val third = pal.ram
    Box(modifier) {
        Canvas(
            modifier = Modifier
                .fillMaxSize()
                .then(
                    if (api31 && pal.blur > 0) Modifier.blur(strength, BlurredEdgeTreatment.Rectangle)
                    else Modifier
                )
        ) {
            val w = size.width
            val h = size.height
            pal.gradientTop?.let { top ->
                drawRect(Brush.verticalGradient(listOf(top, pal.gradientBottom ?: pal.bg)))
            }
            // Blobs: big, overlapping, deliberately saturated so the blur has
            // something to chew on and the light bleeds through the cards.
            fun blob(color: Color, alpha: Float, cx: Float, cy: Float, r: Float) {
                drawCircle(
                    brush = Brush.radialGradient(
                        colors = listOf(
                            color.copy(alpha = alpha * blobAlpha),
                            color.copy(alpha = alpha * 0.55f * blobAlpha),
                            color.copy(alpha = 0f)
                        ),
                        center = Offset(cx, cy),
                        radius = r
                    ),
                    radius = r,
                    center = Offset(cx, cy)
                )
            }
            blob(pal.glowA, 0.30f, w * 0.88f, h * 0.08f, w * 0.95f)
            blob(pal.glowB, 0.26f, w * 0.05f, h * 0.42f, w * 1.05f)
            blob(third, 0.24f, w * 0.62f, h * 0.95f, w * 1.0f)
            if (!api31 || pal.blur == 0) {
                // Wide-stop fallback: the same blobs again with softer,
                // multi-stop edges so the missing RenderEffect is invisible
                // as a hard gradient edge.
                blob(pal.glowA, 0.14f, w * 0.88f, h * 0.08f, w * 1.25f)
                blob(pal.glowB, 0.12f, w * 0.05f, h * 0.42f, w * 1.35f)
                blob(third, 0.10f, w * 0.62f, h * 0.95f, w * 1.3f)
            }
        }
        // Faint vignette keeps the edges of the screen grounded.
        Canvas(Modifier.fillMaxSize()) {
            drawRect(
                Brush.radialGradient(
                    colors = listOf(Color.Transparent, Color.Black.copy(alpha = 0.28f)),
                    center = Offset(size.width / 2f, size.height / 2f),
                    radius = size.width * 0.95f
                )
            )
        }
    }
}

/** Backdrop blur state: KraniumDialog bumps this while open so the root can
 *  blur the activity content behind the dialog window (true "dim + blur"
 *  scrim on API 31+; plain dim on older devices). */
object BackdropState {
    var openDialogs by mutableStateOf(0)
}

/** App background: the deep-blurred backdrop. */
@Composable
fun GlassSurface(modifier: Modifier = Modifier, content: @Composable BoxScope.() -> Unit) {
    Box(modifier = modifier) {
        BlurredBackdrop(Modifier.fillMaxSize())
        content()
    }
}

/** Subtle frosted card: white 0.065→0.03 vertical gradient, 1dp white 0.09
 *  border, 24dp radius, top inner highlight, soft shadow, optional accent
 *  corner glow. Press = scale 0.985 + brighter border. Neumorphism swaps the
 *  gradient for the flat card colour + a soft dual shadow + white border. */
@Composable
fun GlassCard(
    modifier: Modifier = Modifier,
    accent: Color? = null,
    onClick: (() -> Unit)? = null,
    contentPadding: Dp = 16.dp,
    content: @Composable ColumnScope.() -> Unit,
) {
    val pal = Pb.Palette
    val shape = RoundedCornerShape(pal.radius.dp)
    val interaction = remember { MutableInteractionSource() }
    val pressed by if (onClick != null) {
        interaction.collectIsPressedAsState()
    } else {
        remember { mutableStateOf(false) }
    }
    val scale by animateFloatAsState(if (pressed) 0.985f else 1f, label = "glassPress")
    val borderColor = when {
        pal.neo && pressed -> Color(0xFFFFFFFF)
        pal.neo -> Color(0xCCFFFFFF)
        pressed -> accent?.copy(alpha = 0.55f) ?: pal.border.copy(alpha = 0.9f)
        else -> pal.border
    }
    // v0.25.0: cardTint is how much of the token `card` colour is laid over
    // the backdrop (100 = solid neumorph card, 6 = faint glass tint).
    val tint = (pal.cardTint / 100f).coerceIn(0f, 1f)
    val bgBrush = if (pal.neo) {
        Brush.verticalGradient(listOf(pal.card, pal.card))
    } else {
        Brush.verticalGradient(listOf(
            pal.card.copy(alpha = tint),
            pal.card.copy(alpha = tint * 0.6f)
        ))
    }
    val shadowMod = when (pal.shadow) {
        "neumorph" -> Modifier.shadow(
            10.dp, shape, clip = false,
            ambientColor = Color(0x40202A3A), spotColor = Color(0x55202A3A)
        )
        "none" -> Modifier
        else -> Modifier.shadow(
            10.dp, shape, clip = false,
            ambientColor = Color.Black.copy(alpha = 0.35f),
            spotColor = Color.Black.copy(alpha = 0.35f)
        )
    }
    Column(
        modifier = modifier
            .fillMaxWidth()
            .graphicsLayer { scaleX = scale; scaleY = scale }
            .then(shadowMod)
            .clip(shape)
            .background(bgBrush)
            .then(
                if (accent != null && !pal.neo) Modifier.drawBehind {
                    drawRect(
                        Brush.radialGradient(
                            colors = listOf(accent.copy(alpha = 0.10f), Color.Transparent),
                            center = Offset(size.width, 0f),
                            radius = size.width * 0.72f
                        )
                    )
                } else Modifier
            )
            .border(1.dp, borderColor, shape)
            .then(
                if (onClick != null) Modifier.clickable(
                    interactionSource = interaction, indication = null
                ) { onClick() } else Modifier
            )
    ) {
        if (!pal.neo) {
            Box(
                Modifier
                    .fillMaxWidth()
                    .padding(top = 1.dp, start = 22.dp, end = 22.dp)
                    .height(1.dp)
                    .background(Color.White.copy(alpha = 0.12f))
            )
        }
        Column(
            modifier = Modifier.fillMaxWidth().padding(contentPadding),
            verticalArrangement = Arrangement.spacedBy(8.dp),
            content = content
        )
    }
}

// --- buttons ----------------------------------------------------------------

enum class KraniumButtonKind { FILLED, OUTLINE }

@Composable
fun KraniumButton(
    text: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    kind: KraniumButtonKind = KraniumButtonKind.FILLED,
    destructive: Boolean = false,
    enabled: Boolean = true,
    leading: String? = null,
) {
    val interaction = remember { MutableInteractionSource() }
    val pressed by interaction.collectIsPressedAsState()
    val scale by animateFloatAsState(if (pressed) 0.97f else 1f, label = "btnPress")
    val shape = RoundedCornerShape(999.dp)
    val bg = when {
        destructive -> Pb.Pink.copy(alpha = 0.16f)
        kind == KraniumButtonKind.FILLED -> Pb.Pink
        else -> Color.Transparent
    }
    val fg = when {
        destructive -> Pb.Pink
        kind == KraniumButtonKind.FILLED -> Pb.OnAccent
        else -> Pb.Text
    }
    val borderColor = when {
        destructive -> Pb.Pink.copy(alpha = 0.35f)
        kind == KraniumButtonKind.FILLED -> Color.Transparent
        else -> Color.White.copy(alpha = 0.16f)
    }
    Box(
        modifier = modifier
            .graphicsLayer { scaleX = scale; scaleY = scale; alpha = if (enabled) 1f else 0.45f }
            .clip(shape)
            .background(bg)
            .border(1.dp, borderColor, shape)
            .then(
                if (enabled) Modifier.clickable(
                    interactionSource = interaction, indication = null
                ) { onClick() } else Modifier
            )
            .padding(horizontal = 18.dp, vertical = 11.dp),
        contentAlignment = Alignment.Center
    ) {
        Text(
            (if (leading != null) "$leading " else "") + text,
            color = fg,
            fontSize = 13.sp,
            fontWeight = FontWeight.SemiBold,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis
        )
    }
}

@Composable
fun KraniumIconButton(
    glyph: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    tint: Color = Pb.Text,
    size: Dp = 40.dp,
) {
    val interaction = remember { MutableInteractionSource() }
    val pressed by interaction.collectIsPressedAsState()
    val shape = CircleShape
    Box(
        modifier = modifier
            .size(size)
            .clip(shape)
            .background(Color.White.copy(alpha = if (pressed) 0.14f else 0.07f))
            .border(1.dp, Color.White.copy(alpha = if (pressed) 0.24f else 0.10f), shape)
            .clickable(interactionSource = interaction, indication = null) { onClick() },
        contentAlignment = Alignment.Center
    ) {
        Text(glyph, color = tint, fontSize = 16.sp, fontWeight = FontWeight.SemiBold)
    }
}

// --- controls ---------------------------------------------------------------

/** Custom animated switch: 48x28 track, 24dp knob, accent glow when on. */
@Composable
fun KraniumSwitch(
    checked: Boolean,
    onCheckedChange: (Boolean) -> Unit,
    modifier: Modifier = Modifier,
) {
    val track by animateColorAsState(
        if (checked) Pb.Pink else Pb.Track, tween(180), label = "swTrack"
    )
    val knobX by animateDpAsState(if (checked) 22.dp else 2.dp, tween(180), label = "swKnob")
    val shape = RoundedCornerShape(999.dp)
    Box(
        modifier = modifier
            .size(width = 48.dp, height = 28.dp)
            .then(
                if (checked) Modifier.shadow(
                    8.dp, shape, clip = false, ambientColor = Pb.Pink, spotColor = Pb.Pink
                ) else Modifier
            )
            .clip(shape)
            .background(track)
            .border(
                1.dp,
                if (checked) Pb.Pink.copy(alpha = 0.5f) else Color.White.copy(alpha = 0.10f),
                shape
            )
            .clickable(
                interactionSource = remember { MutableInteractionSource() },
                indication = null
            ) { onCheckedChange(!checked) },
        contentAlignment = Alignment.CenterStart
    ) {
        Box(
            modifier = Modifier
                .padding(start = knobX)
                .size(24.dp)
                .clip(CircleShape)
                .background(if (checked) Pb.OnAccent else Color.White.copy(alpha = 0.9f))
        )
    }
}

/** Thin glass slider (0..1). Tap or drag anywhere on the track. */
@Composable
fun KraniumSlider(
    value: Float,
    onValueChange: (Float) -> Unit,
    modifier: Modifier = Modifier,
    color: Color = Pb.Pink,
) {
    var width by remember { mutableStateOf(1f) }
    Box(
        modifier = modifier
            .fillMaxWidth()
            .height(28.dp)
            .pointerInput(Unit) {
                detectTapGestures { off ->
                    if (size.width > 0) onValueChange((off.x / size.width).coerceIn(0f, 1f))
                }
            }
            .pointerInput(Unit) {
                detectHorizontalDragGestures { change, _ ->
                    if (size.width > 0) onValueChange((change.position.x / size.width).coerceIn(0f, 1f))
                }
            }
    ) {
        Canvas(Modifier.fillMaxSize()) {
            width = size.width
            val h = size.height
            val cy = h / 2f
            val trackH = 6.dp.toPx()
            drawRoundRect(
                color = Pb.Track,
                topLeft = Offset(0f, cy - trackH / 2f),
                size = Size(size.width, trackH),
                cornerRadius = androidx.compose.ui.geometry.CornerRadius(trackH / 2f)
            )
            val x = size.width * value.coerceIn(0f, 1f)
            drawRoundRect(
                color = color,
                topLeft = Offset(0f, cy - trackH / 2f),
                size = Size(x.coerceAtLeast(trackH), trackH),
                cornerRadius = androidx.compose.ui.geometry.CornerRadius(trackH / 2f)
            )
            drawCircle(color = color.copy(alpha = 0.22f), radius = 12.dp.toPx(), center = Offset(x, cy))
            drawCircle(color = color, radius = 7.dp.toPx(), center = Offset(x, cy))
            drawCircle(color = Color.White, radius = 3.dp.toPx(), center = Offset(x, cy))
        }
    }
}

@Composable
fun KraniumChip(
    text: String,
    selected: Boolean,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    icon: String? = null,
) {
    val shape = RoundedCornerShape(999.dp)
    Row(
        modifier = modifier
            .then(
                if (selected) Modifier.shadow(
                    8.dp, shape, clip = false,
                    ambientColor = Pb.Pink.copy(alpha = 0.5f), spotColor = Pb.Pink.copy(alpha = 0.5f)
                ) else Modifier
            )
            .clip(shape)
            .background(if (selected) Pb.Pink.copy(alpha = 0.16f) else Color.White.copy(alpha = 0.05f))
            .border(
                1.dp,
                if (selected) Pb.Pink.copy(alpha = 0.55f) else Color.White.copy(alpha = 0.10f),
                shape
            )
            .clickable { onClick() }
            .padding(horizontal = 14.dp, vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(6.dp)
    ) {
        if (!icon.isNullOrBlank()) {
            Text(icon, fontSize = 13.sp, color = if (selected) Pb.Pink else Pb.Muted)
        }
        Text(
            text,
            fontSize = 12.sp,
            fontWeight = if (selected) FontWeight.Bold else FontWeight.Normal,
            color = if (selected) Pb.Pink else Pb.Text,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis
        )
    }
}

/** Segmented pill toggle — light active pill on a dark track. */
@Composable
fun KraniumSegmented(
    options: List<String>,
    selected: Int,
    onSelect: (Int) -> Unit,
    modifier: Modifier = Modifier,
) {
    Row(
        modifier = modifier
            .clip(RoundedCornerShape(999.dp))
            .background(Pb.Track)
            .border(1.dp, Color.White.copy(alpha = 0.06f), RoundedCornerShape(999.dp))
            .padding(3.dp),
        horizontalArrangement = Arrangement.spacedBy(2.dp),
        verticalAlignment = Alignment.CenterVertically
    ) {
        options.forEachIndexed { i, label ->
            val sel = i == selected
            Box(
                modifier = Modifier
                    .clip(RoundedCornerShape(999.dp))
                    .background(if (sel) Pb.Text else Color.Transparent)
                    .clickable { onSelect(i) }
                    .padding(horizontal = 14.dp, vertical = 5.dp),
                contentAlignment = Alignment.Center
            ) {
                Text(
                    label.uppercase(Locale.US),
                    color = if (sel) Pb.Bg else Pb.Muted,
                    fontWeight = FontWeight.Bold,
                    fontSize = 11.sp,
                    letterSpacing = 1.sp
                )
            }
        }
    }
}

/** Glass text input — BasicTextField inside a rounded glass field. */
@Composable
fun KraniumTextField(
    value: String,
    onValueChange: (String) -> Unit,
    modifier: Modifier = Modifier,
    placeholder: String = "",
    label: String? = null,
    singleLine: Boolean = true,
) {
    val shape = RoundedCornerShape(16.dp)
    Column(modifier = modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        if (label != null) {
            Text(
                label.uppercase(Locale.US),
                fontSize = 10.sp,
                letterSpacing = 1.sp,
                color = Pb.Muted,
                fontWeight = FontWeight.Bold
            )
        }
        Box(
            modifier = Modifier
                .fillMaxWidth()
                .clip(shape)
                .background(Color.White.copy(alpha = 0.05f))
                .border(1.dp, Color.White.copy(alpha = 0.10f), shape)
                .padding(horizontal = 14.dp, vertical = 12.dp)
        ) {
            if (value.isEmpty() && placeholder.isNotEmpty()) {
                Text(placeholder, color = Pb.Muted.copy(alpha = 0.7f), fontSize = 14.sp)
            }
            BasicTextField(
                value = value,
                onValueChange = onValueChange,
                singleLine = singleLine,
                textStyle = TextStyle(color = Pb.Text, fontSize = 14.sp),
                cursorBrush = SolidColor(Pb.Pink),
                modifier = Modifier.fillMaxWidth()
            )
        }
    }
}

// --- dialog -----------------------------------------------------------------

/** Glass modal: custom scrim fade + slide-in card. No Material AlertDialog. */
@Composable
fun KraniumDialog(
    onDismiss: () -> Unit,
    title: String,
    actions: @Composable RowScope.() -> Unit = {},
    content: @Composable ColumnScope.() -> Unit,
) {
    var shown by remember { mutableStateOf(false) }
    androidx.compose.runtime.LaunchedEffect(Unit) { shown = true }
    // v0.23.0 deep blur: while a dialog is open the root blurs the activity
    // content behind this window (Modifier.blur on API 31+, dim-only on <31).
    androidx.compose.runtime.DisposableEffect(Unit) {
        BackdropState.openDialogs += 1
        onDispose { BackdropState.openDialogs -= 1 }
    }
    val alpha by animateFloatAsState(if (shown) 1f else 0f, tween(180), label = "dlgAlpha")
    val slide by animateDpAsState(if (shown) 0.dp else 24.dp, tween(220), label = "dlgSlide")
    Dialog(
        onDismissRequest = onDismiss,
        properties = DialogProperties(usePlatformDefaultWidth = false)
    ) {
        Box(
            modifier = Modifier
                .fillMaxSize()
                .background(Color.Black.copy(alpha = 0.62f * alpha))
                .clickable(
                    interactionSource = remember { MutableInteractionSource() },
                    indication = null
                ) { onDismiss() }
                .padding(20.dp),
            contentAlignment = Alignment.Center
        ) {
            Box(modifier = Modifier.graphicsLayer { translationY = slide.value * 3f }) {
                GlassCard(accent = Pb.Pink) {
                    Text(
                        title,
                        style = MaterialTheme.typography.titleMedium,
                        color = Pb.Text
                    )
                    content()
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.End),
                        verticalAlignment = Alignment.CenterVertically,
                        content = actions
                    )
                }
            }
        }
    }
}

// --- navigation -------------------------------------------------------------

data class NavItem(val label: String, val glyph: String)

/** Floating glass pill nav: 5 tabs, active = accent pill + glow + label. */
@Composable
fun KraniumNav(
    items: List<NavItem>,
    selected: Int,
    onSelect: (Int) -> Unit,
    modifier: Modifier = Modifier,
) {
    val shape = RoundedCornerShape(999.dp)
    Row(
        modifier = modifier
            .fillMaxWidth()
            .padding(horizontal = 16.dp, vertical = 8.dp)
            .then(
                if (Pb.Neo) Modifier.shadow(
                    8.dp, shape, clip = false,
                    ambientColor = Color(0x33202A3A), spotColor = Color(0x44202A3A)
                ) else Modifier.shadow(
                    12.dp, shape, clip = false,
                    ambientColor = Color.Black.copy(alpha = 0.4f),
                    spotColor = Color.Black.copy(alpha = 0.4f)
                )
            )
            .clip(shape)
            .background(Color.White.copy(alpha = if (Pb.Neo) 0f else 0.06f))
            .then(
                if (Pb.Neo) Modifier.background(Pb.Card) else Modifier
            )
            .border(1.dp, Color.White.copy(alpha = 0.10f), shape)
            .padding(6.dp),
        horizontalArrangement = Arrangement.SpaceEvenly,
        verticalAlignment = Alignment.CenterVertically
    ) {
        items.forEachIndexed { i, item ->
            val sel = i == selected
            Column(
                modifier = Modifier
                    .weight(1f)
                    .clip(RoundedCornerShape(999.dp))
                    .background(if (sel) Pb.Pink.copy(alpha = 0.16f) else Color.Transparent)
                    .clickable { onSelect(i) }
                    .padding(vertical = 6.dp),
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.spacedBy(2.dp)
            ) {
                Text(item.glyph, fontSize = 16.sp, color = if (sel) Pb.Pink else Pb.Muted)
                Text(
                    item.label,
                    fontSize = 10.sp,
                    fontWeight = if (sel) FontWeight.Bold else FontWeight.Normal,
                    color = if (sel) Pb.Pink else Pb.Muted
                )
                Box(
                    Modifier
                        .size(4.dp)
                        .clip(CircleShape)
                        .background(if (sel) Pb.Pink else Color.Transparent)
                )
            }
        }
    }
}

// --- atoms ------------------------------------------------------------------

@Composable
fun Eyebrow(text: String, color: Color = Pb.Pink, modifier: Modifier = Modifier) {
    Text(
        text.uppercase(Locale.US),
        modifier = modifier,
        style = MaterialTheme.typography.labelSmall.copy(
            fontWeight = FontWeight.Bold,
            fontStyle = FontStyle.Italic,
            letterSpacing = 1.1.sp,
            fontSize = 11.sp
        ),
        color = color,
        maxLines = 1,
        overflow = TextOverflow.Ellipsis
    )
}

@Composable
fun PillBar(frac: Float, color: Color, modifier: Modifier = Modifier, height: Dp = 4.dp) {
    Box(
        modifier = modifier
            .fillMaxWidth()
            .height(height)
            .clip(RoundedCornerShape(999.dp))
            .background(Pb.Track)
    ) {
        Box(
            modifier = Modifier
                .fillMaxWidth(frac.coerceIn(0f, 1f))
                .fillMaxHeight()
                .clip(RoundedCornerShape(999.dp))
                .background(color)
        )
    }
}

private val AvatarPalette = listOf(
    Color(0xFFA8E6CF), Color(0xFFFFD3B6), Color(0xFFB5D6FF), Color(0xFFE0C3FC),
    Color(0xFFFFF3B0), Color(0xFFB2F7EF), Color(0xFFFFC9DE), Color(0xFFC7F0BD)
)

fun avatarColor(name: String): Color {
    var h = 0
    for (c in name) h = (h * 31 + c.code) and 0x7FFFFFFF
    return AvatarPalette[h % AvatarPalette.size]
}

@Composable
fun LetterAvatar(name: String, size: Dp = 32.dp) {
    Box(
        modifier = Modifier.size(size).clip(CircleShape).background(avatarColor(name)),
        contentAlignment = Alignment.Center
    ) {
        Text(
            name.trim().take(1).uppercase(Locale.US).ifBlank { "?" },
            color = Color(0xFF0B100E),
            fontWeight = FontWeight.Bold,
            fontSize = (size.value * 0.45f).sp
        )
    }
}

/** Sparkline — smooth cubic line + gradient fill + a dot on the last point. */
@Composable
fun Sparkline(values: List<Float>, color: Color, modifier: Modifier = Modifier) {
    if (values.size < 2) return
    Canvas(modifier = modifier.fillMaxWidth().height(36.dp)) {
        val maxV = values.maxOrNull() ?: 1f
        val minV = values.minOrNull() ?: 0f
        val span = (maxV - minV).coerceAtLeast(0.0001f)
        val w = size.width
        val h = size.height
        val pts = values.mapIndexed { i, v ->
            val x = w * i / (values.size - 1).toFloat()
            val y = h - (h * 0.86f) * ((v - minV) / span) - h * 0.07f
            Offset(x, y)
        }
        val line = Path().apply {
            moveTo(pts[0].x, pts[0].y)
            for (i in 1 until pts.size) {
                val prev = pts[i - 1]
                val cur = pts[i]
                val midX = (prev.x + cur.x) / 2f
                cubicTo(midX, prev.y, midX, cur.y, cur.x, cur.y)
            }
        }
        val fill = Path().apply {
            addPath(line)
            lineTo(pts.last().x, h)
            lineTo(pts.first().x, h)
            close()
        }
        drawPath(
            fill,
            Brush.verticalGradient(
                listOf(color.copy(alpha = 0.34f), color.copy(alpha = 0.0f)),
                startY = 0f, endY = h
            )
        )
        drawPath(
            line, color,
            style = Stroke(width = 2.dp.toPx(), cap = StrokeCap.Round, join = StrokeJoin.Round)
        )
        drawCircle(color = color.copy(alpha = 0.28f), radius = 5.dp.toPx(), center = pts.last())
        drawCircle(color = color, radius = 2.5.dp.toPx(), center = pts.last())
    }
}

/** Circular progress with a rounded cap + muted track. */
@Composable
fun RingGauge(
    frac: Float,
    color: Color,
    modifier: Modifier = Modifier,
    size: Dp = 64.dp,
    stroke: Dp = 7.dp,
    label: String? = null,
) {
    Box(modifier = modifier.size(size), contentAlignment = Alignment.Center) {
        Canvas(Modifier.fillMaxSize()) {
            val sw = stroke.toPx()
            val inset = sw / 2f
            val arcSize = Size(this.size.width - sw, this.size.height - sw)
            val topLeft = Offset(inset, inset)
            drawArc(
                color = Pb.Track, startAngle = -90f, sweepAngle = 360f, useCenter = false,
                topLeft = topLeft, size = arcSize,
                style = Stroke(width = sw, cap = StrokeCap.Round)
            )
            drawArc(
                color = color, startAngle = -90f,
                sweepAngle = 360f * frac.coerceIn(0f, 1f), useCenter = false,
                topLeft = topLeft, size = arcSize,
                style = Stroke(width = sw, cap = StrokeCap.Round)
            )
        }
        if (label != null) {
            Text(label, color = Pb.Text, fontSize = 13.sp, fontWeight = FontWeight.Bold)
        }
    }
}

/** Label + right-aligned bold value + thin coloured bar (metric rows). */
@Composable
fun StatRow(label: String, value: String, frac: Float, color: Color) {
    Column(verticalArrangement = Arrangement.spacedBy(5.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(
                label.uppercase(Locale.US),
                fontSize = 11.sp,
                letterSpacing = 1.sp,
                color = Pb.Muted,
                modifier = Modifier.weight(1f)
            )
            Text(value, fontSize = 15.sp, fontWeight = FontWeight.Bold, color = Pb.Text)
        }
        PillBar(frac, color)
    }
}
