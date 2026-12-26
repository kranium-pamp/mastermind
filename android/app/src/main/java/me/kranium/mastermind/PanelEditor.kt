package me.kranium.mastermind

// Task 3.10 (v0.23.0) — Home-Assistant-style on-device edit mode.
// The panel becomes editable in place: a pages strip (chips, add, current page
// opens rename/icon/reorder/delete), tiles with a drag handle (long-press to
// reorder with haptic feedback), a size button cycling sm → md → wide, ✎ opens
// the widget sheet (title, colour swatches, icon glyph, delete) and "+ Add
// widget" opens the catalog (search + requires). Everything is local until
// Done: a history stack (20 steps) powers Undo; Done saves through
// POST /widgets/layout (existing widgets + pages, atomic) plus the explicit
// create/delete endpoints for new/removed widgets.

import android.content.Context
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectDragGesturesAfterLongPress
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import me.kranium.mastermind.ui.Eyebrow
import me.kranium.mastermind.ui.GlassCard
import me.kranium.mastermind.ui.GlassSurface
import me.kranium.mastermind.ui.KraniumButton
import me.kranium.mastermind.ui.KraniumButtonKind
import me.kranium.mastermind.ui.KraniumChip
import me.kranium.mastermind.ui.KraniumDialog
import me.kranium.mastermind.ui.KraniumIconButton
import me.kranium.mastermind.ui.KraniumTextField
import me.kranium.mastermind.ui.Pb
import org.json.JSONObject
import kotlin.math.roundToInt

private data class DraftPage(val id: Int, val name: String, val icon: String, val isNew: Boolean = false)

private data class DraftWidget(
    val key: String,
    val id: String,
    val type: String,
    val title: String,
    val config: JSONObject,
    val page: Int,
    val size: String,
    val enabled: Boolean,
    val isNew: Boolean = false,
    // Task 3.12 (v0.25.0): 4-col grid span + height units (w 1..4, h 1..3).
    val w: Int = 2,
    val h: Int = 1,
)

private data class DraftSnap(
    val pages: List<DraftPage>,
    val widgets: List<DraftWidget>,
    val cur: Int,
)

private val DRAFT_SWATCHES = listOf(
    "#FF4D8F", "#22D3EE", "#6EE7A0", "#FFB454",
    "#B79CFF", "#A9C7FF", "#FF6B7A", "#F8FAFC"
)

private fun draftHex(s: String?): Color? {
    if (s == null || s.length != 7 || s[0] != '#') return null
    val v = s.substring(1).toLongOrNull(16) ?: return null
    return Color(0xFF000000L or v)
}

// Legacy size → (w,h) for catalog defaults; the editor then steps w/h freely.
private fun sizeWH(s: String): Pair<Int, Int> = when (s) {
    "sm" -> 1 to 1
    "wide" -> 4 to 2
    else -> 2 to 1
}

@Composable
fun PanelEditOverlay(
    widgets: List<Widgets.Widget>?,
    types: List<Widgets.Type>,
    pages: List<Dash.Page>,
    templates: List<Dash.Template>,
    startPageId: Int,
    msg: String?,
    onApplyTemplate: (String, String) -> Unit,
    onClose: (changed: Boolean) -> Unit,
) {
    val ctx = LocalContext.current
    val haptics = LocalHapticFeedback.current
    val density = LocalDensity.current
    val rowPx = with(density) { 116.dp.toPx() }
    val buzz = { haptics.performHapticFeedback(HapticFeedbackType.LongPress) }

    val draftPages = remember {
        mutableStateListOf<DraftPage>().apply {
            if (pages.isEmpty()) add(DraftPage(0, "Home", "", true))
            else pages.forEach { add(DraftPage(it.id, it.name, it.icon)) }
        }
    }
    val draftWidgets = remember {
        mutableStateListOf<DraftWidget>().apply {
            widgets?.forEach {
                add(
                    DraftWidget(
                        key = it.id, id = it.id, type = it.type, title = it.title,
                        config = JSONObject(it.config.toString()), page = it.page,
                        size = it.size, enabled = it.enabled, w = it.w, h = it.h
                    )
                )
            }
        }
    }
    var nextPageId by remember {
        mutableStateOf((draftPages.maxOfOrNull { it.id } ?: 0) + 1)
    }
    var newSeq by remember { mutableStateOf(0) }
    var curPageId by remember {
        mutableStateOf(
            if (draftPages.any { it.id == startPageId }) startPageId else draftPages.first().id
        )
    }
    val history = remember { mutableStateListOf<DraftSnap>() }
    val deletedWidgets = remember { mutableStateListOf<String>() }
    val deletedPages = remember { mutableStateListOf<Int>() }

    var saving by remember { mutableStateOf(false) }
    var err by remember { mutableStateOf<String?>(null) }
    var sheetKey by remember { mutableStateOf<String?>(null) }
    var showCatalog by remember { mutableStateOf(false) }
    var catalogFilter by remember { mutableStateOf("") }
    var pageDialog by remember { mutableStateOf(false) }
    var pageName by remember { mutableStateOf("") }
    var pageIcon by remember { mutableStateOf("") }
    var showTemplates by remember { mutableStateOf(false) }
    var dragKey by remember { mutableStateOf<String?>(null) }
    var dragOffset by remember { mutableStateOf(0f) }

    fun snap() = DraftSnap(draftPages.toList(), draftWidgets.toList(), curPageId)
    fun pushHistory() {
        history.add(snap())
        while (history.size > 20) history.removeAt(0)
    }
    fun undo() {
        val s = history.removeLastOrNull() ?: return
        draftPages.clear(); draftPages.addAll(s.pages)
        draftWidgets.clear(); draftWidgets.addAll(s.widgets)
        curPageId = s.cur
        // A page/widget restored from history must not stay in the delete list.
        deletedWidgets.clear(); deletedPages.clear()
        buzz()
    }
    fun pageWidgets() = draftWidgets.filter { it.page == curPageId }
    fun replaceWidget(w: DraftWidget) {
        val i = draftWidgets.indexOfFirst { it.key == w.key }
        if (i >= 0) draftWidgets[i] = w
    }
    fun moveWidget(key: String, toIndexInPage: Int) {
        val list = pageWidgets()
        val from = list.indexOfFirst { it.key == key }
        if (from < 0) return
        val to = toIndexInPage.coerceIn(0, list.size - 1)
        if (to == from) return
        pushHistory()
        val idxs = draftWidgets.indices.filter { draftWidgets[it].page == curPageId }
        val targetGlobal = idxs[to]
        val moving = draftWidgets[idxs[from]]
        draftWidgets.removeAt(idxs[from])
        draftWidgets.add(targetGlobal, moving)
    }

    fun save() {
        if (saving) return
        saving = true
        err = null
        val workPages = draftPages.toList()
        val work = draftWidgets.toMutableList()
        val delW = deletedWidgets.toList()
        val delP = deletedPages.toList()
        Thread {
            var failure: String? = null
            try {
                fun pageJson(): org.json.JSONArray {
                    val arr = org.json.JSONArray()
                    workPages.forEachIndexed { i, p ->
                        arr.put(
                            JSONObject().put("id", p.id).put("name", p.name)
                                .put("icon", p.icon).put("position", i)
                        )
                    }
                    return arr
                }
                fun widgetJson(list: List<DraftWidget>): org.json.JSONArray {
                    val arr = org.json.JSONArray()
                    workPages.forEach { p ->
                        list.filter { it.page == p.id }.forEachIndexed { i, w ->
                            arr.put(
                                JSONObject().put("id", w.id).put("page", w.page)
                                    .put("position", i).put("w", w.w).put("h", w.h)
                                    .put("config", w.config)
                            )
                        }
                    }
                    return arr
                }
                fun layoutNow(): String? {
                    val cfg = ConfigStore.load(ctx)
                    // HubApi.layout takes List<JSONObject>; rebuild here.
                    val pList = ArrayList<JSONObject>()
                    val pArr = pageJson()
                    for (i in 0 until pArr.length()) pList.add(pArr.getJSONObject(i))
                    val wList = ArrayList<JSONObject>()
                    val wArr = widgetJson(work.filter { !it.isNew })
                    for (i in 0 until wArr.length()) wList.add(wArr.getJSONObject(i))
                    return Widgets.layout(ctx, pList, wList)
                }
                // 1) pages (create missing, rename, reorder) + existing widgets.
                layoutNow()?.let { throw Exception(it) }
                // 2) create new widgets (server allocates their ids), keeping the
                //    mapping so a retry after a later failure never duplicates.
                for (i in work.indices) {
                    val w = work[i]
                    if (!w.isNew) continue
                    val (id, e) = Widgets.createEx(
                        ctx, w.type, w.title, w.page, w.w, w.h, w.config
                    )
                    if (id == null) throw Exception(e ?: "could not create ${w.title}")
                    work[i] = w.copy(key = id, id = id, isNew = false)
                    draftWidgets.clear(); draftWidgets.addAll(work)
                }
                // 3) final atomic layout including the newly created ids.
                val cfg = ConfigStore.load(ctx)
                val pList = ArrayList<JSONObject>()
                val pArr = pageJson()
                for (i in 0 until pArr.length()) pList.add(pArr.getJSONObject(i))
                val wList = ArrayList<JSONObject>()
                val wArr = widgetJson(work)
                for (i in 0 until wArr.length()) wList.add(wArr.getJSONObject(i))
                Widgets.layout(ctx, pList, wList)?.let { throw Exception(it) }
                // 4) explicit deletes (layout never deletes).
                for (id in delW) {
                    Widgets.remove(ctx, id)?.let { throw Exception(it) }
                }
                for (pid in delP) {
                    if (workPages.size == 1) break
                    Dash.deletePage(ctx, pid)?.let { throw Exception(it) }
                }
            } catch (ex: Exception) {
                failure = ex.message ?: "save failed"
            }
            if (failure == null) {
                saving = false
                onClose(true)
            } else {
                saving = false
                err = failure
            }
        }.start()
    }

    val sheetWidget = draftWidgets.firstOrNull { it.key == sheetKey }
    val curPage = draftPages.firstOrNull { it.id == curPageId } ?: draftPages.first()

    GlassSurface(modifier = Modifier.fillMaxSize()) {
        Column(
            modifier = Modifier.fillMaxSize().padding(horizontal = 16.dp, vertical = 10.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp)
        ) {
            // --- header ---------------------------------------------------
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                Eyebrow("EDIT MODE", color = Pb.Pink, modifier = Modifier.weight(1f))
                if (templates.isNotEmpty()) {
                    KraniumChip("Templates", false, { showTemplates = true })
                }
            }
            // --- pages strip ----------------------------------------------
            Row(
                modifier = Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                verticalAlignment = Alignment.CenterVertically
            ) {
                for (p in draftPages) {
                    val sel = p.id == curPageId
                    KraniumChip(
                        text = p.name,
                        icon = p.icon.takeIf { it.isNotBlank() },
                        selected = sel,
                        onClick = {
                            if (sel) {
                                pageName = p.name
                                pageIcon = p.icon
                                pageDialog = true
                            } else curPageId = p.id
                        }
                    )
                }
                KraniumChip(
                    text = "Add",
                    icon = "＋",
                    selected = false,
                    onClick = {
                        pushHistory()
                        val np = DraftPage(nextPageId, "Page ${draftPages.size + 1}", "", true)
                        nextPageId += 1
                        draftPages.add(np)
                        curPageId = np.id
                        pageName = np.name
                        pageIcon = np.icon
                        pageDialog = true
                    }
                )
            }

            // --- editable grid --------------------------------------------
            Column(
                modifier = Modifier.fillMaxWidth().weight(1f).verticalScroll(rememberScrollState()),
                verticalArrangement = Arrangement.spacedBy(12.dp)
            ) {
                val list = pageWidgets()
                // v0.25.0: group into 4-col rows by span — widgets flow left to
                // right; a widget whose w would overflow wraps to the next row.
                val rows = ArrayList<List<DraftWidget>>()
                var curRow = ArrayList<DraftWidget>()
                var curSpan = 0
                for (w in list) {
                    val span = w.w.coerceIn(1, 4)
                    if (curRow.isNotEmpty() && curSpan + span > 4) {
                        rows.add(curRow); curRow = ArrayList(); curSpan = 0
                    }
                    curRow.add(w); curSpan += span
                    if (curSpan >= 4) { rows.add(curRow); curRow = ArrayList(); curSpan = 0 }
                }
                if (curRow.isNotEmpty()) rows.add(curRow)
                for (row in rows) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.spacedBy(12.dp)
                    ) {
                        for (w in row) {
                            val tint = draftHex(w.config.optString("color")) ?: Pb.Pink
                            val dragging = dragKey == w.key
                            val mod = Modifier.weight(w.w.coerceIn(1, 4).toFloat())
                            GlassCard(
                                modifier = mod
                                    .height((w.h * 72 + 40).dp)
                                    .graphicsLayer {
                                        translationY = if (dragging) dragOffset else 0f
                                        scaleX = if (dragging) 1.03f else 1f
                                        scaleY = if (dragging) 1.03f else 1f
                                        alpha = if (dragging) 0.92f else 1f
                                    },
                                accent = tint,
                                contentPadding = 12.dp,
                                onClick = {
                                    sheetKey = w.key
                                }
                            ) {
                                Row(
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.spacedBy(6.dp)
                                ) {
                                    // drag handle: long-press and pull to reorder
                                    Box(
                                        modifier = Modifier
                                            .size(28.dp)
                                            .clip(RoundedCornerShape(8.dp))
                                            .background(Color.White.copy(alpha = 0.06f))
                                            .pointerInput(w.key) {
                                                detectDragGesturesAfterLongPress(
                                                    onDragStart = {
                                                        buzz()
                                                        dragKey = w.key
                                                        dragOffset = 0f
                                                    },
                                                    onDrag = { change, amount ->
                                                        change.consume()
                                                        dragOffset += amount.y
                                                    },
                                                    onDragEnd = {
                                                        val start = pageWidgets()
                                                            .indexOfFirst { it.key == w.key }
                                                        val delta = (dragOffset / rowPx).roundToInt()
                                                        val target = start + delta
                                                        dragKey = null
                                                        dragOffset = 0f
                                                        if (start >= 0) moveWidget(w.key, target)
                                                    },
                                                    onDragCancel = {
                                                        dragKey = null
                                                        dragOffset = 0f
                                                    }
                                                )
                                            },
                                        contentAlignment = Alignment.Center
                                    ) {
                                        Text("⋮⋮", color = Pb.Muted, fontSize = 13.sp)
                                    }
                                    val icon = w.config.optString("icon").takeIf { it.isNotBlank() }
                                    Text(
                                        (if (icon != null) "$icon " else "") + w.title,
                                        color = Pb.Text,
                                        fontSize = 13.sp,
                                        fontWeight = FontWeight.SemiBold,
                                        maxLines = 1,
                                        overflow = TextOverflow.Ellipsis,
                                        modifier = Modifier.weight(1f)
                                    )
                                    KraniumIconButton(
                                        glyph = "✎",
                                        onClick = { sheetKey = w.key },
                                        tint = Pb.Muted,
                                        size = 32.dp
                                    )
                                }
                                Row(
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.spacedBy(8.dp)
                                ) {
                                    Text(
                                        w.type,
                                        color = Pb.Muted,
                                        fontSize = 10.sp,
                                        maxLines = 1,
                                        overflow = TextOverflow.Ellipsis,
                                        modifier = Modifier.weight(1f)
                                    )
                                    // v0.25.0: show the span; w/h steppers live in
                                    // the widget sheet (tap the card).
                                    KraniumChip(
                                        text = "${w.w}×${w.h}",
                                        selected = w.w >= 4,
                                        onClick = { sheetKey = w.key }
                                    )
                                }
                            }
                        }
                    }
                }
                // "+ Add widget" tile opens the catalog
                Box(
                    modifier = Modifier
                        .fillMaxWidth()
                        .heightIn(min = 64.dp)
                        .clip(RoundedCornerShape(24.dp))
                        .background(Color.White.copy(alpha = 0.03f))
                        .border(1.dp, Color.White.copy(alpha = 0.10f), RoundedCornerShape(24.dp))
                        .clickable {
                            catalogFilter = ""
                            showCatalog = true
                        },
                    contentAlignment = Alignment.Center
                ) {
                    Text(
                        "＋ Add widget",
                        color = Pb.Pink,
                        fontSize = 14.sp,
                        fontWeight = FontWeight.SemiBold
                    )
                }
            }

            // --- bottom bar: Undo / Done ----------------------------------
            (err ?: msg)?.let {
                Text(it, color = Color(0xFFFF8A9B), fontSize = 12.sp)
            }
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                verticalAlignment = Alignment.CenterVertically
            ) {
                KraniumButton(
                    text = "Undo",
                    leading = "↶",
                    onClick = { undo() },
                    enabled = history.isNotEmpty() && !saving,
                    kind = KraniumButtonKind.OUTLINE
                )
                Box(Modifier.weight(1f))
                KraniumButton(
                    text = if (saving) "Saving…" else "Done",
                    onClick = { save() },
                    enabled = !saving
                )
                KraniumIconButton(
                    glyph = "✕",
                    onClick = { if (!saving) onClose(false) },
                    tint = Pb.Muted
                )
            }
        }
    }

    // --- widget sheet ------------------------------------------------------
    if (sheetWidget != null) {
        var title by remember(sheetWidget.key) { mutableStateOf(sheetWidget.title) }
        var icon by remember(sheetWidget.key) { mutableStateOf(sheetWidget.config.optString("icon")) }
        var color by remember(sheetWidget.key) {
            mutableStateOf(sheetWidget.config.optString("color").takeIf { it.isNotBlank() })
        }
        var ww by remember(sheetWidget.key) { mutableStateOf(sheetWidget.w) }
        var hh by remember(sheetWidget.key) { mutableStateOf(sheetWidget.h) }
        KraniumDialog(
            onDismiss = { sheetKey = null },
            title = "Edit widget",
            actions = {
                KraniumButton(
                    text = "Delete",
                    onClick = {
                        pushHistory()
                        draftWidgets.removeAll { it.key == sheetWidget.key }
                        if (!sheetWidget.isNew && sheetWidget.id.isNotEmpty()) {
                            deletedWidgets.add(sheetWidget.id)
                        }
                        sheetKey = null
                    },
                    destructive = true,
                    kind = KraniumButtonKind.OUTLINE
                )
                KraniumButton(
                    text = "Save",
                    onClick = {
                        val cfg = JSONObject(sheetWidget.config.toString())
                        if (icon.isNotBlank()) cfg.put("icon", icon.trim()) else cfg.remove("icon")
                        if (color != null) cfg.put("color", color) else cfg.remove("color")
                        pushHistory()
                        replaceWidget(
                            sheetWidget.copy(
                                title = title.trim().ifBlank { sheetWidget.title },
                                config = cfg,
                                w = ww.coerceIn(1, 4),
                                h = hh.coerceIn(1, 3)
                            )
                        )
                        sheetKey = null
                    }
                )
            }
        ) {
            KraniumTextField(value = title, onValueChange = { title = it }, label = "Title")
            KraniumTextField(value = icon, onValueChange = { icon = it }, label = "Icon glyph")
            Text("COLOUR", color = Pb.Muted, fontSize = 10.sp, letterSpacing = 1.sp)
            Row(
                modifier = Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                verticalAlignment = Alignment.CenterVertically
            ) {
                Box(
                    modifier = Modifier
                        .size(28.dp)
                        .clip(CircleShape)
                        .background(Pb.Track)
                        .border(2.dp, if (color == null) Pb.Pink else Pb.Border, CircleShape)
                        .clickable { color = null },
                    contentAlignment = Alignment.Center
                ) { Text("∅", fontSize = 12.sp, color = Pb.Muted) }
                for (hex in DRAFT_SWATCHES) {
                    val col = draftHex(hex) ?: continue
                    Box(
                        modifier = Modifier
                            .size(28.dp)
                            .clip(CircleShape)
                            .background(col)
                            .border(
                                2.dp,
                                if (color.equals(hex, ignoreCase = true)) Pb.Text else Color.Transparent,
                                CircleShape
                            )
                            .clickable { color = hex }
                    )
                }
            }
            // v0.25.0: size steppers — w 1..4 columns of the 4-col grid, h 1..3.
            Text("SIZE", color = Pb.Muted, fontSize = 10.sp, letterSpacing = 1.sp)
            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                Text("W", color = Pb.Muted, fontSize = 11.sp)
                KraniumIconButton(
                    glyph = "−",
                    onClick = { if (ww > 1) ww -= 1 },
                    tint = if (ww > 1) Pb.Text else Pb.Muted,
                    size = 32.dp
                )
                Text("$ww", color = Pb.Text, fontSize = 14.sp, fontWeight = FontWeight.Bold)
                KraniumIconButton(
                    glyph = "＋",
                    onClick = { if (ww < 4) ww += 1 },
                    tint = if (ww < 4) Pb.Text else Pb.Muted,
                    size = 32.dp
                )
                Box(Modifier.width(6.dp))
                Text("H", color = Pb.Muted, fontSize = 11.sp)
                KraniumIconButton(
                    glyph = "−",
                    onClick = { if (hh > 1) hh -= 1 },
                    tint = if (hh > 1) Pb.Text else Pb.Muted,
                    size = 32.dp
                )
                Text("$hh", color = Pb.Text, fontSize = 14.sp, fontWeight = FontWeight.Bold)
                KraniumIconButton(
                    glyph = "＋",
                    onClick = { if (hh < 3) hh += 1 },
                    tint = if (hh < 3) Pb.Text else Pb.Muted,
                    size = 32.dp
                )
            }
        }
    }

    // --- catalog -----------------------------------------------------------
    if (showCatalog) {
        val q = catalogFilter.trim().lowercase()
        val shown = if (q.isEmpty()) types else types.filter { t ->
            t.name.lowercase().contains(q) || t.type.lowercase().contains(q) ||
                t.description.lowercase().contains(q) || t.requires.lowercase().contains(q)
        }
        KraniumDialog(
            onDismiss = { showCatalog = false },
            title = "Add widget",
            actions = {
                KraniumButton(
                    text = "Close",
                    onClick = { showCatalog = false },
                    kind = KraniumButtonKind.OUTLINE
                )
            }
        ) {
            KraniumTextField(
                value = catalogFilter,
                onValueChange = { catalogFilter = it },
                placeholder = "Search widgets"
            )
            Column(
                modifier = Modifier.fillMaxWidth().heightIn(max = 320.dp)
                    .verticalScroll(rememberScrollState()),
                verticalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                if (shown.isEmpty()) {
                    Text("No widget matches.", color = Pb.Muted, fontSize = 12.sp)
                }
                for (t in shown) {
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .clip(RoundedCornerShape(16.dp))
                            .background(Color.White.copy(alpha = 0.04f))
                            .padding(10.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(8.dp)
                    ) {
                        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                            Text(t.name, color = Pb.Text, fontSize = 13.sp, fontWeight = FontWeight.SemiBold)
                            Text(
                                t.description,
                                color = Pb.Muted,
                                fontSize = 11.sp,
                                maxLines = 2,
                                overflow = TextOverflow.Ellipsis
                            )
                            if (t.requires.isNotBlank()) {
                                Text(t.requires, color = Pb.Pink, fontSize = 10.sp)
                            }
                        }
                        KraniumButton(
                            text = "Add",
                            leading = "＋",
                            onClick = {
                                pushHistory()
                                val key = "new-${newSeq++}"
                                val (dw, dh) = sizeWH(t.size)
                                draftWidgets.add(
                                    DraftWidget(
                                        key = key, id = "", type = t.type, title = t.name,
                                        config = JSONObject(t.defaultConfig.toString()),
                                        page = curPageId, size = t.size, enabled = true,
                                        isNew = true, w = dw, h = dh
                                    )
                                )
                                showCatalog = false
                            },
                            kind = KraniumButtonKind.OUTLINE
                        )
                    }
                }
            }
        }
    }

    // --- page dialog (rename / icon / reorder / delete) --------------------
    if (pageDialog) {
        val idx = draftPages.indexOfFirst { it.id == curPageId }
        KraniumDialog(
            onDismiss = { pageDialog = false },
            title = "Page",
            actions = {
                if (draftPages.size > 1) {
                    KraniumButton(
                        text = "Delete",
                        onClick = {
                            val p = draftPages.firstOrNull { it.id == curPageId } ?: return@KraniumButton
                            pushHistory()
                            draftPages.remove(p)
                            if (!p.isNew) deletedPages.add(p.id)
                            val target = draftPages.first().id
                            for (j in draftWidgets.indices) {
                                if (draftWidgets[j].page == p.id) {
                                    draftWidgets[j] = draftWidgets[j].copy(page = target)
                                }
                            }
                            curPageId = target
                            pageDialog = false
                        },
                        destructive = true,
                        kind = KraniumButtonKind.OUTLINE
                    )
                }
                KraniumButton(
                    text = "Save",
                    onClick = {
                        val p = draftPages.firstOrNull { it.id == curPageId }
                        if (p != null) {
                            pushHistory()
                            val i = draftPages.indexOf(p)
                            draftPages[i] = p.copy(
                                name = pageName.trim().ifBlank { p.name },
                                icon = pageIcon.trim()
                            )
                        }
                        pageDialog = false
                    }
                )
            }
        ) {
            KraniumTextField(value = pageName, onValueChange = { pageName = it }, label = "Page name")
            KraniumTextField(value = pageIcon, onValueChange = { pageIcon = it }, label = "Icon glyph")
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                KraniumButton(
                    text = "◀ Move left",
                    onClick = {
                        if (idx > 0) {
                            pushHistory()
                            val p = draftPages.removeAt(idx)
                            draftPages.add(idx - 1, p)
                        }
                    },
                    enabled = idx > 0,
                    kind = KraniumButtonKind.OUTLINE
                )
                KraniumButton(
                    text = "Move right ▶",
                    onClick = {
                        if (idx >= 0 && idx < draftPages.size - 1) {
                            pushHistory()
                            val p = draftPages.removeAt(idx)
                            draftPages.add(idx + 1, p)
                        }
                    },
                    enabled = idx >= 0 && idx < draftPages.size - 1,
                    kind = KraniumButtonKind.OUTLINE
                )
            }
        }
    }

    // --- templates (apply closes edit mode and reloads) --------------------
    if (showTemplates) {
        var confirm by remember { mutableStateOf<Pair<Dash.Template, String>?>(null) }
        val pending = confirm
        if (pending == null) {
            KraniumDialog(
                onDismiss = { showTemplates = false },
                title = "Templates",
                actions = {
                    KraniumButton(
                        text = "Close",
                        onClick = { showTemplates = false },
                        kind = KraniumButtonKind.OUTLINE
                    )
                }
            ) {
                Column(
                    modifier = Modifier.fillMaxWidth().heightIn(max = 320.dp)
                        .verticalScroll(rememberScrollState()),
                    verticalArrangement = Arrangement.spacedBy(8.dp)
                ) {
                    for (t in templates) {
                        Column(
                            modifier = Modifier.fillMaxWidth()
                                .clip(RoundedCornerShape(16.dp))
                                .background(Color.White.copy(alpha = 0.04f))
                                .padding(10.dp),
                            verticalArrangement = Arrangement.spacedBy(6.dp)
                        ) {
                            Text(t.name, color = Pb.Text, fontSize = 13.sp, fontWeight = FontWeight.SemiBold)
                            Text(
                                t.description,
                                color = Pb.Muted,
                                fontSize = 11.sp,
                                maxLines = 2,
                                overflow = TextOverflow.Ellipsis
                            )
                            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                KraniumButton(
                                    text = "Append",
                                    onClick = { confirm = t to "append" },
                                    kind = KraniumButtonKind.OUTLINE
                                )
                                KraniumButton(
                                    text = "Replace",
                                    onClick = { confirm = t to "replace" },
                                    destructive = true,
                                    kind = KraniumButtonKind.OUTLINE
                                )
                            }
                        }
                    }
                }
            }
        } else {
            val (tpl, mode) = pending
            KraniumDialog(
                onDismiss = { confirm = null },
                title = "Apply ${tpl.name}?",
                actions = {
                    KraniumButton(
                        text = "Cancel",
                        onClick = { confirm = null },
                        kind = KraniumButtonKind.OUTLINE
                    )
                    KraniumButton(
                        text = if (mode == "replace") "Replace" else "Append",
                        onClick = {
                            onApplyTemplate(tpl.id, mode)
                            confirm = null
                            showTemplates = false
                            onClose(true)
                        },
                        destructive = mode == "replace"
                    )
                }
            ) {
                Text(
                    if (mode == "replace")
                        "Replace removes every current page and widget, then inserts ${tpl.pages.joinToString(", ")} with ${tpl.widgets.size} widgets."
                    else
                        "Append adds a new ${tpl.pages.joinToString(", ")} page with ${tpl.widgets.size} widgets after your existing pages.",
                    color = Pb.Muted,
                    fontSize = 13.sp
                )
            }
        }
    }
}
