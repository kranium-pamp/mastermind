package me.kranium.mastermind

import android.content.Context
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONArray
import org.json.JSONObject

// Task 2.3 (v0.12.0) — REST clients for the new hub surfaces: WG peer
// management (can_enroll gated) and clip history. Same mTLS/header identity
// pattern as Trust.kt: when a cert bundle is present the cert IS the identity,
// legacy builds send x-client-cn. Errors surface as nullable results /
// message strings — every section renders its own loading/empty/error state.

// --- WG peer management (GET never carries key material; DELETE is guarded
// hub-side against inventory-mapped and reserved addresses; the `removable`
// flag the hub computes drives the UI's remove buttons) ----------------------
object Wg {

    data class Peer(
        val id: String,
        val name: String,
        val address: String?,
        val enabled: Boolean,
        val lastHandshake: String?,
        val removable: Boolean,
    )

    class HttpError(val code: Int, message: String) : Exception(message)

    private fun call(ctx: Context, req: Request): String {
        val cfg = ConfigStore.load(ctx)
        val mtls = CertAuth.build(ctx)
        val http = mtls ?: OkHttpClient()
        val b = if (mtls == null) req.newBuilder().header("x-client-cn", cfg.deviceId) else req.newBuilder()
        http.newCall(b.build()).execute().use { resp ->
            val body = resp.body?.string().orEmpty()
            if (!resp.isSuccessful) throw HttpError(resp.code, "hub said HTTP ${resp.code}: ${body.take(200)}")
            return body
        }
    }

    /** GET /wg/peers → list; null on any failure (UI shows its error state). */
    fun list(ctx: Context): List<Peer>? = try {
        val cfg = ConfigStore.load(ctx)
        val body = call(ctx, Request.Builder().url(cfg.httpBase() + "/wg/peers").get().build())
        val arr = JSONObject(body).optJSONArray("peers") ?: JSONArray()
        val rows = ArrayList<Peer>(arr.length())
        for (i in 0 until arr.length()) {
            val o = arr.getJSONObject(i)
            val id = o.optString("id")
            if (id.isNotEmpty()) {
                rows.add(
                    Peer(
                        id = id,
                        name = o.optString("name"),
                        address = if (o.isNull("address")) null else o.optString("address"),
                        enabled = o.optBoolean("enabled"),
                        lastHandshake = if (o.isNull("lastHandshake")) null else o.optString("lastHandshake"),
                        removable = o.optBoolean("removable"),
                    )
                )
            }
        }
        rows
    } catch (_: Exception) {
        null
    }

    /** DELETE /wg/peers/:id. Returns null on success, error text otherwise. */
    fun delete(ctx: Context, id: String): String? = try {
        val cfg = ConfigStore.load(ctx)
        call(ctx, Request.Builder().url(cfg.httpBase() + "/wg/peers/$id").delete().build())
        null
    } catch (e: Exception) {
        e.message
    }
}

// --- clip history (fleet data: every device reads; pin/unpin/delete) ---------
object Clips {

    data class Clip(
        val id: String,
        val from: String,
        val text: String,
        val pinned: Boolean,
        val createdAt: String,
        // v0.17.0 (Task 3.4): image clips (null for text clips).
        val imageMime: String? = null,
        val imageB64: String? = null,
    )

    private fun call(ctx: Context, req: Request): String {
        val cfg = ConfigStore.load(ctx)
        val mtls = CertAuth.build(ctx)
        val http = mtls ?: OkHttpClient()
        val b = if (mtls == null) req.newBuilder().header("x-client-cn", cfg.deviceId) else req.newBuilder()
        http.newCall(b.build()).execute().use { resp ->
            val body = resp.body?.string().orEmpty()
            if (!resp.isSuccessful) throw Exception("hub said HTTP ${resp.code}: ${body.take(200)}")
            return body
        }
    }

    /** GET /clips → the 50-row window (pinned first, newest first). */
    fun list(ctx: Context): List<Clip>? = try {
        val cfg = ConfigStore.load(ctx)
        val body = call(ctx, Request.Builder().url(cfg.httpBase() + "/clips").get().build())
        val arr = JSONObject(body).optJSONArray("clips") ?: JSONArray()
        val rows = ArrayList<Clip>(arr.length())
        for (i in 0 until arr.length()) {
            val o = arr.getJSONObject(i)
            val id = o.optString("id")
            if (id.isNotEmpty()) {
                rows.add(
                    Clip(
                        id = id,
                        from = o.optString("from_device"),
                        text = o.optString("text"),
                        pinned = o.optBoolean("pinned"),
                        createdAt = o.optString("created_at"),
                        imageMime = o.optString("image_mime").takeIf { it.isNotEmpty() && it != "null" },
                        imageB64 = o.optString("image_b64").takeIf { it.isNotEmpty() && it != "null" },
                    )
                )
            }
        }
        rows
    } catch (_: Exception) {
        null
    }

    /** POST /clips/:id/pin or /unpin. Returns null on success, error text otherwise. */
    fun setPinned(ctx: Context, id: String, pin: Boolean): String? = try {
        val cfg = ConfigStore.load(ctx)
        call(
            ctx,
            Request.Builder()
                .url(cfg.httpBase() + "/clips/$id/${if (pin) "pin" else "unpin"}")
                .post("{}".toRequestBody("application/json".toMediaType()))
                .build()
        )
        null
    } catch (e: Exception) {
        e.message
    }

    /** DELETE /clips/:id. Returns null on success, error text otherwise. */
    fun delete(ctx: Context, id: String): String? = try {
        val cfg = ConfigStore.load(ctx)
        call(ctx, Request.Builder().url(cfg.httpBase() + "/clips/$id").delete().build())
        null
    } catch (e: Exception) {
        e.message
    }
}

// --- Task 3.1 (v0.14.0): notification mirror (GET /notifications) ------------
// Fleet-wide recent notifications, newest first (hub keeps the 100 newest).
object Notifs {

    data class Notif(
        val id: String,
        val from: String,
        val app: String,
        val title: String,
        val text: String,
        val ts: Long,
    )

    private fun call(ctx: Context, req: Request): String {
        val cfg = ConfigStore.load(ctx)
        val mtls = CertAuth.build(ctx)
        val http = mtls ?: OkHttpClient()
        val b = if (mtls == null) req.newBuilder().header("x-client-cn", cfg.deviceId) else req.newBuilder()
        http.newCall(b.build()).execute().use { resp ->
            val body = resp.body?.string().orEmpty()
            if (!resp.isSuccessful) throw Exception("hub said HTTP ${resp.code}: ${body.take(200)}")
            return body
        }
    }

    /** GET /notifications → the 100-row window; null on any failure. */
    fun list(ctx: Context): List<Notif>? = try {
        val cfg = ConfigStore.load(ctx)
        val body = call(ctx, Request.Builder().url(cfg.httpBase() + "/notifications").get().build())
        val arr = JSONObject(body).optJSONArray("notifications") ?: JSONArray()
        val rows = ArrayList<Notif>(arr.length())
        for (i in 0 until arr.length()) {
            val o = arr.getJSONObject(i)
            val id = o.optString("id")
            if (id.isNotEmpty()) {
                rows.add(
                    Notif(
                        id = id,
                        from = o.optString("from_device"),
                        app = o.optString("app"),
                        title = o.optString("title"),
                        text = o.optString("text"),
                        ts = o.optLong("ts"),
                    )
                )
            }
        }
        rows
    } catch (_: Exception) {
        null
    }
}

// --- Task 3.0 (v0.13.0): user-defined actions catalog ------------------------
// GET /actions is any-device; writes are can_enroll-gated hub-side (a 403
// surfaces as the error string the editor dialog shows). Specs ride as JSON:
// shell {command, run_mode}; phone {type, params}.
object Actions {

    private fun call(ctx: Context, req: Request): String {
        val cfg = ConfigStore.load(ctx)
        val mtls = CertAuth.build(ctx)
        val http = mtls ?: OkHttpClient()
        val b = if (mtls == null) req.newBuilder().header("x-client-cn", cfg.deviceId) else req.newBuilder()
        http.newCall(b.build()).execute().use { resp ->
            val body = resp.body?.string().orEmpty()
            if (!resp.isSuccessful) throw Exception("hub said HTTP ${resp.code}: ${body.take(200)}")
            return body
        }
    }

    private fun parse(o: JSONObject): ActionInfo? {
        val id = o.optString("id")
        if (id.isEmpty()) return null
        return ActionInfo(
            id = id,
            label = o.optString("label"),
            kind = o.optString("kind"),
            target = o.optString("target"),
            spec = o.optJSONObject("spec") ?: JSONObject(),
            destructive = o.optBoolean("destructive"),
        )
    }

    /** GET /actions → full catalog; null on any failure (UI keeps last data). */
    fun list(ctx: Context): List<ActionInfo>? = try {
        val cfg = ConfigStore.load(ctx)
        val body = call(ctx, Request.Builder().url(cfg.httpBase() + "/actions").get().build())
        val arr = JSONObject(body).optJSONArray("actions") ?: JSONArray()
        val rows = ArrayList<ActionInfo>(arr.length())
        for (i in 0 until arr.length()) parse(arr.getJSONObject(i))?.let { rows.add(it) }
        rows
    } catch (_: Exception) {
        null
    }

    /** POST /actions. Returns null on success, error text otherwise. */
    fun create(ctx: Context, label: String, kind: String, target: String,
               spec: JSONObject, destructive: Boolean): String? = try {
        val cfg = ConfigStore.load(ctx)
        val body = JSONObject()
            .put("label", label)
            .put("kind", kind)
            .put("target", target)
            .put("spec", spec)
            .put("destructive", destructive)
        call(
            ctx,
            Request.Builder()
                .url(cfg.httpBase() + "/actions")
                .post(body.toString().toRequestBody("application/json".toMediaType()))
                .build()
        )
        null
    } catch (e: Exception) {
        e.message
    }

    /** PATCH /actions/:id. Returns null on success, error text otherwise. */
    fun update(ctx: Context, id: String, body: JSONObject): String? = try {
        val cfg = ConfigStore.load(ctx)
        call(
            ctx,
            Request.Builder()
                .url(cfg.httpBase() + "/actions/$id")
                .patch(body.toString().toRequestBody("application/json".toMediaType()))
                .build()
        )
        null
    } catch (e: Exception) {
        e.message
    }

    /** DELETE /actions/:id. Returns null on success, error text otherwise. */
    fun delete(ctx: Context, id: String): String? = try {
        val cfg = ConfigStore.load(ctx)
        call(ctx, Request.Builder().url(cfg.httpBase() + "/actions/$id").delete().build())
        null
    } catch (e: Exception) {
        e.message
    }
}

// --- Task 3.6 (v0.19.0): control-panel widgets --------------------------------
// The hub owns the layout (`/widgets` rows) and computes every card payload
// (`/widgets/data`, 5s cache). GET is any-device; ALL writes are can_enroll
// gated hub-side — a 403 surfaces as the error string the editor shows.
object Widgets {

    data class Type(
        val type: String,
        val name: String,
        val description: String,
        val size: String,
        val defaultConfig: JSONObject,
        val requires: String = "",
    )

    data class Widget(
        val id: String,
        val type: String,
        val title: String,
        val config: JSONObject,
        val page: Int,
        val position: Int,
        val size: String,
        val enabled: Boolean,
        // Task 3.12 (v0.25.0): 4-col grid span + height units (w 1..4, h 1..3).
        val w: Int = 2,
        val h: Int = 1,
    )

    private fun call(ctx: Context, req: Request): String {
        val cfg = ConfigStore.load(ctx)
        val mtls = CertAuth.build(ctx)
        val http = mtls ?: OkHttpClient()
        val b = if (mtls == null) req.newBuilder().header("x-client-cn", cfg.deviceId) else req.newBuilder()
        http.newCall(b.build()).execute().use { resp ->
            val body = resp.body?.string().orEmpty()
            if (!resp.isSuccessful) throw Exception("hub said HTTP ${resp.code}: ${body.take(200)}")
            return body
        }
    }

    private fun parseWidget(o: JSONObject): Widget? {
        val id = o.optString("id")
        if (id.isEmpty()) return null
        val size = o.optString("size", "md")
        val dw = when (size) { "wide" -> 4; "sm" -> 1; else -> 2 }
        val dh = if (size == "wide") 2 else 1
        return Widget(
            id = id,
            type = o.optString("type"),
            title = o.optString("title"),
            config = o.optJSONObject("config") ?: JSONObject(),
            page = o.optInt("page", 0),
            position = o.optInt("position", 0),
            size = size,
            enabled = o.optBoolean("enabled", true),
            w = o.optInt("w", dw).coerceIn(1, 4),
            h = o.optInt("h", dh).coerceIn(1, 3),
        )
    }

    /** GET /widgets → (type catalog, layout rows); null on any failure. */
    fun list(ctx: Context): Pair<List<Type>, List<Widget>>? = try {
        val cfg = ConfigStore.load(ctx)
        val body = call(ctx, Request.Builder().url(cfg.httpBase() + "/widgets").get().build())
        val o = JSONObject(body)
        val tArr = o.optJSONArray("types") ?: JSONArray()
        val wArr = o.optJSONArray("widgets") ?: JSONArray()
        val types = ArrayList<Type>(tArr.length())
        for (i in 0 until tArr.length()) {
            val t = tArr.getJSONObject(i)
            types.add(
                Type(
                    type = t.optString("type"),
                    name = t.optString("name"),
                    description = t.optString("description"),
                    size = t.optString("size", "md"),
                    defaultConfig = t.optJSONObject("default_config") ?: JSONObject(),
                    requires = t.optString("requires", ""),
                )
            )
        }
        val rows = ArrayList<Widget>(wArr.length())
        for (i in 0 until wArr.length()) parseWidget(wArr.getJSONObject(i))?.let { rows.add(it) }
        types to rows
    } catch (_: Exception) {
        null
    }

    /** GET /widgets/data → the { <widget_id>: payload } map; null on failure. */
    fun data(ctx: Context): JSONObject? = try {
        val cfg = ConfigStore.load(ctx)
        val body = call(ctx, Request.Builder().url(cfg.httpBase() + "/widgets/data").get().build())
        JSONObject(body).optJSONObject("data")
    } catch (_: Exception) {
        null
    }

    /** POST /widgets. Returns null on success, error text otherwise. */
    fun create(ctx: Context, type: String, title: String?, page: Int = 0): String? = try {
        val cfg = ConfigStore.load(ctx)
        val body = JSONObject().put("type", type)
        if (!title.isNullOrBlank()) body.put("title", title)
        if (page != 0) body.put("page", page)
        call(
            ctx,
            Request.Builder().url(cfg.httpBase() + "/widgets")
                .post(body.toString().toRequestBody("application/json".toMediaType()))
                .build()
        )
        null
    } catch (e: Exception) {
        e.message
    }

    /** PATCH /widgets/:id. Returns null on success, error text otherwise. */
    fun update(ctx: Context, id: String, body: JSONObject): String? = try {
        val cfg = ConfigStore.load(ctx)
        call(
            ctx,
            Request.Builder().url(cfg.httpBase() + "/widgets/$id")
                .patch(body.toString().toRequestBody("application/json".toMediaType()))
                .build()
        )
        null
    } catch (e: Exception) {
        e.message
    }

    /** DELETE /widgets/:id. Returns null on success, error text otherwise. */
    fun remove(ctx: Context, id: String): String? = try {
        val cfg = ConfigStore.load(ctx)
        call(ctx, Request.Builder().url(cfg.httpBase() + "/widgets/$id").delete().build())
        null
    } catch (e: Exception) {
        e.message
    }

    /** POST /widgets/reorder {order:[ids]}. Returns null on success, error text otherwise. */
    fun reorder(ctx: Context, order: List<String>): String? = try {
        val cfg = ConfigStore.load(ctx)
        val arr = JSONArray()
        for (id in order) arr.put(id)
        call(
            ctx,
            Request.Builder().url(cfg.httpBase() + "/widgets/reorder")
                .post(JSONObject().put("order", arr).toString()
                    .toRequestBody("application/json".toMediaType()))
                .build()
        )
        null
    } catch (e: Exception) {
        e.message
    }

    /** Task 3.10 (v0.23.0): POST /widgets with size + config, returning the
     *  new widget id. Pair(id, error) — exactly one is non-null.
     *  v0.25.0: w/h are the truth (4-col grid). */
    fun createEx(
        ctx: Context, type: String, title: String?, page: Int = 0,
        w: Int = 2, h: Int = 1, config: JSONObject? = null,
    ): Pair<String?, String?> = try {
        val cfg = ConfigStore.load(ctx)
        val body = JSONObject().put("type", type)
        if (!title.isNullOrBlank()) body.put("title", title)
        body.put("page", page)
        body.put("w", w).put("h", h)
        if (config != null) body.put("config", config)
        val out = call(
            ctx,
            Request.Builder().url(cfg.httpBase() + "/widgets")
                .post(body.toString().toRequestBody("application/json".toMediaType()))
                .build()
        )
        JSONObject(out).optJSONObject("widget")?.optString("id") to null
    } catch (e: Exception) {
        null to (e.message ?: "create failed")
    }

    /** Task 3.10: POST /widgets/layout — atomic pages + widget layout save.
     *  `pages` / `widgets` are already-shaped JSON objects. Null on success. */
    fun layout(ctx: Context, pages: List<JSONObject>, widgets: List<JSONObject>): String? = try {
        val cfg = ConfigStore.load(ctx)
        val pArr = JSONArray(); for (p in pages) pArr.put(p)
        val wArr = JSONArray(); for (w in widgets) wArr.put(w)
        call(
            ctx,
            Request.Builder().url(cfg.httpBase() + "/widgets/layout")
                .post(JSONObject().put("pages", pArr).put("widgets", wArr).toString()
                    .toRequestBody("application/json".toMediaType()))
                .build()
        )
        null
    } catch (e: Exception) {
        e.message
    }
}

// --- Task 3.9 (v0.22.0): dashboard pages, theme + templates --------------------
// GET is any-device; every write is can_enroll gated hub-side (403 surfaces as
// the error string the editor/settings shows).
object Dash {

    data class Page(val id: Int, val name: String, val icon: String)

    data class Template(
        val id: String,
        val name: String,
        val description: String,
        val pages: List<String>,
        val widgets: List<String>,
    )

    private fun call(ctx: Context, req: Request): String {
        val cfg = ConfigStore.load(ctx)
        val mtls = CertAuth.build(ctx)
        val http = mtls ?: OkHttpClient()
        val b = if (mtls == null) req.newBuilder().header("x-client-cn", cfg.deviceId) else req.newBuilder()
        http.newCall(b.build()).execute().use { resp ->
            val body = resp.body?.string().orEmpty()
            if (!resp.isSuccessful) throw Exception("hub said HTTP ${resp.code}: ${body.take(200)}")
            return body
        }
    }

    private fun postJson(ctx: Context, path: String, body: JSONObject): String {
        val cfg = ConfigStore.load(ctx)
        return call(
            ctx,
            Request.Builder().url(cfg.httpBase() + path)
                .post(body.toString().toRequestBody("application/json".toMediaType()))
                .build()
        )
    }

    /** GET /pages → the ordered pager tabs; null on any failure. */
    fun pages(ctx: Context): List<Page>? = try {
        val cfg = ConfigStore.load(ctx)
        val body = call(ctx, Request.Builder().url(cfg.httpBase() + "/pages").get().build())
        val arr = JSONObject(body).optJSONArray("pages") ?: JSONArray()
        val rows = ArrayList<Page>(arr.length())
        for (i in 0 until arr.length()) {
            val o = arr.getJSONObject(i)
            rows.add(Page(o.optInt("id", 0), o.optString("name", "Page"), o.optString("icon", "")))
        }
        rows
    } catch (_: Exception) {
        null
    }

    fun createPage(ctx: Context, name: String, icon: String = ""): String? = try {
        postJson(ctx, "/pages", JSONObject().put("name", name).put("icon", icon))
        null
    } catch (e: Exception) {
        e.message
    }

    fun updatePage(ctx: Context, id: Int, name: String, icon: String): String? = try {
        val cfg = ConfigStore.load(ctx)
        call(
            ctx,
            Request.Builder().url(cfg.httpBase() + "/pages/$id")
                .patch(JSONObject().put("name", name).put("icon", icon).toString()
                    .toRequestBody("application/json".toMediaType()))
                .build()
        )
        null
    } catch (e: Exception) {
        e.message
    }

    fun deletePage(ctx: Context, id: Int): String? = try {
        val cfg = ConfigStore.load(ctx)
        call(ctx, Request.Builder().url(cfg.httpBase() + "/pages/$id").delete().build())
        null
    } catch (e: Exception) {
        e.message
    }

    /** GET /settings/theme → palette id; null on failure. */
    fun theme(ctx: Context): String? = try {
        val cfg = ConfigStore.load(ctx)
        val body = call(ctx, Request.Builder().url(cfg.httpBase() + "/settings/theme").get().build())
        JSONObject(body).optString("theme", "phonebox").ifBlank { "phonebox" }
    } catch (_: Exception) {
        null
    }

    /** PUT /settings/theme. Returns null on success, error text otherwise. */
    fun setTheme(ctx: Context, id: String): String? = try {
        val cfg = ConfigStore.load(ctx)
        call(
            ctx,
            Request.Builder().url(cfg.httpBase() + "/settings/theme")
                .put(JSONObject().put("theme", id).toString()
                    .toRequestBody("application/json".toMediaType()))
                .build()
        )
        null
    } catch (e: Exception) {
        e.message
    }

    /** GET /templates → the three ready-made dashboard sets. */
    fun templates(ctx: Context): List<Template>? = try {
        val cfg = ConfigStore.load(ctx)
        val body = call(ctx, Request.Builder().url(cfg.httpBase() + "/templates").get().build())
        val arr = JSONObject(body).optJSONArray("templates") ?: JSONArray()
        val rows = ArrayList<Template>(arr.length())
        for (i in 0 until arr.length()) {
            val o = arr.getJSONObject(i)
            val pages = ArrayList<String>()
            o.optJSONArray("pages")?.let { a -> for (j in 0 until a.length()) pages.add(a.optString(j)) }
            val widgets = ArrayList<String>()
            o.optJSONArray("widgets")?.let { a ->
                for (j in 0 until a.length()) widgets.add(a.optJSONObject(j)?.optString("type", "") ?: "")
            }
            rows.add(
                Template(
                    id = o.optString("id"),
                    name = o.optString("name"),
                    description = o.optString("description"),
                    pages = pages,
                    widgets = widgets,
                )
            )
        }
        rows
    } catch (_: Exception) {
        null
    }

    /** POST /templates/:id/apply {mode}. Returns null on success, error text otherwise. */
    fun applyTemplate(ctx: Context, id: String, mode: String): String? = try {
        postJson(ctx, "/templates/$id/apply", JSONObject().put("mode", mode))
        null
    } catch (e: Exception) {
        e.message
    }

    /** Task 3.12 (v0.25.0): GET /themes → built-in + custom palettes as
     *  ThemePalette objects built from the hub's token schema. Custom ids are
     *  "custom:<slug>". Null on failure. */
    fun themes(ctx: Context): List<me.kranium.mastermind.ui.ThemePalette>? = try {
        val cfg = ConfigStore.load(ctx)
        val body = call(ctx, Request.Builder().url(cfg.httpBase() + "/themes").get().build())
        val o = JSONObject(body)
        val out = ArrayList<me.kranium.mastermind.ui.ThemePalette>()
        for (key in listOf("builtins", "custom")) {
            val arr = o.optJSONArray(key) ?: continue
            for (i in 0 until arr.length()) {
                val t = arr.getJSONObject(i)
                val id = t.optString("id")
                val tokens = me.kranium.mastermind.ui.ThemeTokens.parse(t.optJSONObject("tokens")) ?: continue
                val pid = if (key == "custom") "custom:$id" else id
                out.add(tokens.toPalette(pid, t.optString("name", id), if (key == "custom") "Custom" else ""))
            }
        }
        out
    } catch (_: Exception) {
        null
    }

    /** POST /studio/session → Pair(url, error). Opens the browser Studio. */
    fun studioSession(ctx: Context): Pair<String?, String?> = try {
        val cfg = ConfigStore.load(ctx)
        val body = call(
            ctx,
            Request.Builder().url(cfg.httpBase() + "/studio/session")
                .post("{}".toRequestBody("application/json".toMediaType()))
                .build()
        )
        val url = JSONObject(body).optString("url").takeIf { it.isNotBlank() }
        url to (if (url == null) "hub returned no studio url" else null)
    } catch (e: Exception) {
        null to (e.message ?: "studio unavailable")
    }
}
