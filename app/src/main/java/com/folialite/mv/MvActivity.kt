package com.folialite.mv

import android.annotation.SuppressLint
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.graphics.drawable.GradientDrawable
import android.os.Bundle
import android.text.TextUtils
import android.util.TypedValue
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import android.widget.ArrayAdapter
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.ListView
import android.widget.TextView
import androidx.appcompat.app.AppCompatActivity
import androidx.media3.common.MediaItem
import androidx.media3.common.util.UnstableApi
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.ui.PlayerView
import com.folialite.net.LoopbackProxy
import kotlin.math.abs

/**
 * MV 全屏播放。
 *
 * 布局原则：画面优先。控件只有三处——
 *   1. 左上角歌名（一行，半透明），右上角三颗 26dp 的小圆：画质 / 播放暂停 / 关闭；
 *   2. 右下角一颗小胶囊显示当前片源，点一下才展开四个片源的迷你按钮；
 *   3. 候选列表默认收起，点「候选」才浮出来，且只占下沿一小块。
 * 手势：左右拖动快进快退（松手才 seek，拖动时不狂刷解码器），点一下隐/现控件。
 */
@UnstableApi
class MvActivity : AppCompatActivity() {

    companion object {
        private const val EXTRA_TITLE = "title"
        private const val EXTRA_ARTIST = "artist"

        fun intent(context: Context, title: String, artist: String): Intent =
            Intent(context, MvActivity::class.java)
                .putExtra(EXTRA_TITLE, title)
                .putExtra(EXTRA_ARTIST, artist)
    }

    private lateinit var player: ExoPlayer
    private lateinit var playerView: PlayerView
    private lateinit var listView: ListView
    private lateinit var titleView: TextView
    private lateinit var statusView: TextView
    private lateinit var qualityButton: TextView
    private lateinit var resizeButton: TextView
    private lateinit var playButton: TextView
    private lateinit var sourcePill: TextView
    private lateinit var seekHint: TextView
    private lateinit var adapter: ArrayAdapter<String>

    private val sourceChips = LinkedHashMap<String, TextView>()
    private var sourcePopup: LinearLayout? = null
    private var loginChip: TextView? = null
    private var listCard: LinearLayout? = null
    private var topBar: View? = null
    private var bottomDock: View? = null

    private var source = MvApi.KUGOU
    private var keyword = ""
    private var candidates: List<MvApi.Candidate> = emptyList()
    private var streams: List<MvApi.Stream> = emptyList()
    private var qualityIndex = 0
    private var current: MvApi.Candidate? = null

    private var pausedMusic = false
    private var chromeVisible = true
    private var resizeMode = 0

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        androidx.core.view.WindowCompat.setDecorFitsSystemWindows(window, false)
        window.statusBarColor = Color.TRANSPARENT
        window.navigationBarColor = Color.TRANSPARENT
        androidx.core.view.WindowInsetsControllerCompat(window, window.decorView).apply {
            hide(androidx.core.view.WindowInsetsCompat.Type.systemBars())
            systemBarsBehavior = androidx.core.view.WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
        }
        if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.P) {
            window.attributes.layoutInDisplayCutoutMode =
                android.view.WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES
        }
        MvLogin.load(this)
        window.addFlags(android.view.WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        // lite 播放的是系统里的播放器：放 MV 时把它暂停，退出再续上
        pausedMusic = com.folialite.media.MediaRepo.playing
        if (pausedMusic) com.folialite.media.MediaRepo.control("pause")
        player = ExoPlayer.Builder(this).build()
        buildUi()

        player.addListener(object : androidx.media3.common.Player.Listener {
            override fun onIsPlayingChanged(isPlaying: Boolean) {
                playButton.text = if (isPlaying) "❙❙" else "▶"
            }
        })

        val title = intent.getStringExtra(EXTRA_TITLE).orEmpty()
        val artist = intent.getStringExtra(EXTRA_ARTIST).orEmpty()
        keyword = listOf(title, artist).filter { it.isNotBlank() }.joinToString(" ").trim()
        titleView.text = keyword.ifBlank { "MV" }
        if (keyword.isBlank()) {
            setStatus("当前没有正在播放的歌，搜不到 MV")
        } else {
            selectSource(source)
        }
    }

    override fun onDestroy() {
        runCatching { player.release() }
        if (pausedMusic) {
            pausedMusic = false
            com.folialite.media.MediaRepo.control("play")
        }
        super.onDestroy()
    }

    // ---------------- 界面 ----------------

    @SuppressLint("ClickableViewAccessibility")
    private fun buildUi() {
        val root = FrameLayout(this).apply { setBackgroundColor(Color.BLACK) }

        playerView = PlayerView(this).apply {
            useController = false
            setShowNextButton(false)
            setShowPreviousButton(false)
            setBackgroundColor(Color.BLACK)
        }
        playerView.player = player
        resizeMode = com.folialite.Prefs.mvResizeMode
        root.addView(playerView, FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT,
        ))

        // 拖动时的时间气泡，居中偏上
        seekHint = TextView(this).apply {
            setTextColor(Color.WHITE)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 15f)
            gravity = Gravity.CENTER
            setPadding(dp(14), dp(8), dp(14), dp(8))
            background = roundBg("#B3000000", 10)
            visibility = View.GONE
        }
        root.addView(seekHint, FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT,
        ).apply { gravity = Gravity.CENTER })

        // ---- 顶栏：歌名 + 三颗小圆 ----
        val top = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(dp(12), dp(10), dp(10), dp(6))
            background = GradientDrawable(
                GradientDrawable.Orientation.TOP_BOTTOM,
                intArrayOf(Color.parseColor("#99000000"), Color.TRANSPARENT),
            )
        }
        titleView = TextView(this).apply {
            setTextColor(Color.WHITE)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f)
            maxLines = 1
            ellipsize = TextUtils.TruncateAt.END
            alpha = 0.85f
        }
        top.addView(titleView, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))

        resizeButton = circleChip("适应").apply {
            setOnClickListener { cycleResize() }
        }
        top.addView(resizeButton, LinearLayout.LayoutParams(dp(46), dp(30)).apply { marginStart = dp(6) })

        qualityButton = circleChip("2K").apply {
            setOnClickListener { cycleQuality() }
            visibility = View.GONE
        }
        top.addView(qualityButton, LinearLayout.LayoutParams(dp(34), dp(30)).apply { marginStart = dp(6) })

        playButton = circleChip("❙❙").apply {
            setOnClickListener { if (player.isPlaying) player.pause() else player.play() }
        }
        top.addView(playButton, LinearLayout.LayoutParams(dp(34), dp(30)).apply { marginStart = dp(6) })

        val close = circleChip("✕").apply { setOnClickListener { finish() } }
        top.addView(close, LinearLayout.LayoutParams(dp(34), dp(30)).apply { marginStart = dp(6) })

        root.addView(top, FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT,
        ).apply { gravity = Gravity.TOP })
        topBar = top

        // ---- 底部迷你坞：片源胶囊 + 候选 ----
        val dock = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.END
            setPadding(dp(10), 0, dp(10), dp(12))
        }

        // 片源小行（默认隐藏，点片源胶囊才展开）
        val popup = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.END
            visibility = View.GONE
        }
        MvApi.SOURCES.forEach { id ->
            val item = miniChip(MvApi.sourceLabel(id)).apply { setOnClickListener { selectSource(id) } }
            sourceChips[id] = item
            popup.addView(item, LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, dp(30)).apply {
                marginStart = dp(6)
            })
        }
        loginChip = miniChip("登录").apply {
            visibility = View.GONE
            setOnClickListener {
                startActivity(MvLoginActivity.intent(this@MvActivity, source))
            }
        }
        popup.addView(loginChip, LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, dp(30)).apply {
            marginStart = dp(6)
        })

        dock.addView(popup, LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT,
        ).apply { gravity = Gravity.END; bottomMargin = dp(8) })
        sourcePopup = popup

        val actions = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.END
        }
        sourcePill = miniChip(MvApi.sourceLabel(source) + " ▴").apply {
            setOnClickListener {
                val show = sourcePopup?.visibility != View.VISIBLE
                sourcePopup?.visibility = if (show) View.VISIBLE else View.GONE
            }
        }
        actions.addView(sourcePill, LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, dp(32)))

        val listButton = miniChip("候选").apply { setOnClickListener { toggleList() } }
        actions.addView(listButton, LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, dp(32)).apply {
            marginStart = dp(6)
        })

        dock.addView(actions, LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT,
        ).apply { gravity = Gravity.END })

        root.addView(dock, FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT,
        ).apply { gravity = Gravity.BOTTOM or Gravity.END })
        bottomDock = dock

        // ---- 候选卡片：默认收起 ----
        val card = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            background = roundBg("#CC0B0B0F", 16)
            setPadding(dp(4), dp(4), dp(4), dp(4))
            visibility = View.GONE
        }
        statusView = TextView(this).apply {
            setTextColor(Color.parseColor("#9BA0AE"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 11f)
            setPadding(dp(10), dp(7), dp(10), dp(5))
            text = "正在搜…"
            maxLines = 1
            ellipsize = TextUtils.TruncateAt.END
        }
        card.addView(statusView)

        adapter = ArrayAdapter(this, android.R.layout.simple_list_item_1, ArrayList<String>())
        listView = ListView(this).apply {
            setBackgroundColor(Color.TRANSPARENT)
            setOnItemClickListener { _, _, position, _ ->
                candidates.getOrNull(position)?.let { playCandidate(it) }
            }
        }
        listView.adapter = adapter
        card.addView(listView, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(168)))

        root.addView(card, FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT,
        ).apply {
            gravity = Gravity.BOTTOM
            setMargins(dp(10), 0, dp(10), dp(56))
        })
        listCard = card

        playerView.setOnTouchListener(seekOrToggleTouch())

        setContentView(root)
        applyResizeMode()
        paintChips()
    }

    /** 左右拖 = 快进快退（松手才跳），轻点 = 隐/现控件。 */
    @SuppressLint("ClickableViewAccessibility")
    private fun seekOrToggleTouch(): View.OnTouchListener {
        var downX = 0f
        var downY = 0f
        var seeking = false
        var startPos = 0L
        var target = 0L
        return View.OnTouchListener { _, event ->
            when (event.actionMasked) {
                MotionEvent.ACTION_DOWN -> {
                    downX = event.x
                    downY = event.y
                    seeking = false
                    startPos = player.currentPosition
                    target = startPos
                    true
                }
                MotionEvent.ACTION_MOVE -> {
                    val dx = event.x - downX
                    val dy = event.y - downY
                    if (!seeking && abs(dx) > dp(16) && abs(dx) > abs(dy) * 1.4f) seeking = true
                    if (seeking) {
                        val duration = player.duration.coerceAtLeast(1L)
                        val width = playerView.width.coerceAtLeast(1)
                        // 半屏 = 整首的一半，拖满一屏正好一首
                        val delta = (dx / width * duration * 1.0f).toLong()
                        target = (startPos + delta).coerceIn(0L, duration)
                        seekHint.text = (if (delta >= 0) "+" else "-") + fmt(abs(target - startPos)) + "  " + fmt(target)
                        seekHint.visibility = View.VISIBLE
                    }
                    true
                }
                MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> {
                    if (seeking) {
                        player.seekTo(target)
                        seekHint.animate().alpha(0f).setDuration(160).withEndAction {
                            seekHint.visibility = View.GONE
                            seekHint.alpha = 1f
                        }.start()
                    } else if (event.actionMasked == MotionEvent.ACTION_UP) {
                        toggleChrome()
                    }
                    true
                }
                else -> false
            }
        }
    }

    private fun toggleChrome() {
        chromeVisible = !chromeVisible
        val alpha = if (chromeVisible) 1f else 0f
        topBar?.animate()?.alpha(alpha)?.setDuration(160)?.start()
        bottomDock?.animate()?.alpha(alpha)?.setDuration(160)?.start()
        if (!chromeVisible) {
            sourcePopup?.visibility = View.GONE
            listCard?.visibility = View.GONE
        }
    }

    private fun toggleList() {
        val card = listCard ?: return
        card.visibility = if (card.visibility == View.VISIBLE) View.GONE else View.VISIBLE
    }

    // ---------------- 小组件 ----------------

    private fun roundBg(color: String, radius: Int): GradientDrawable = GradientDrawable().apply {
        setColor(Color.parseColor(color))
        cornerRadius = dp(radius).toFloat()
        setStroke(dp(1), Color.parseColor("#1FFFFFFF"))
    }

    private fun circleChip(text: String): TextView = TextView(this).apply {
        setText(text)
        setTextColor(Color.parseColor("#E9EBF2"))
        setTextSize(TypedValue.COMPLEX_UNIT_SP, 11f)
        gravity = Gravity.CENTER
    }

    override fun onResume() {
        super.onResume()
        // MV 期间一律常亮（lite 没有单独的开关，看视频不该自己灭屏）
        window.addFlags(android.view.WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        // 从登录页回来刷新一下「登录」入口
        loginChip?.let { updateLoginChip() }
    }

    private fun updateLoginChip() {
        val chip = loginChip ?: return
        val needLogin = (source == MvApi.QQ || source == MvApi.BILIBILI) && !MvLogin.loggedIn(source)
        chip.visibility = if (needLogin) View.VISIBLE else View.GONE
        if (needLogin) chip.text = "登录" + MvApi.sourceLabel(source)
    }

    private fun miniChip(text: String): TextView = TextView(this).apply {
        setText(text)
        setTextColor(Color.parseColor("#E9EBF2"))
        setTextSize(TypedValue.COMPLEX_UNIT_SP, 11f)
        gravity = Gravity.CENTER
        setPadding(dp(10), 0, dp(10), 0)
        background = roundBg("#99000000", 16)
        alpha = 0.92f
    }

    private fun paintChips() {
        sourceChips.forEach { (id, view) ->
            val active = id == source
            (view.background as? GradientDrawable)?.apply {
                setColor(Color.parseColor(if (active) "#E60EA5E9" else "#99000000"))
                setStroke(dp(1), if (active) Color.TRANSPARENT else Color.parseColor("#1FFFFFFF"))
            }
            view.setTextColor(Color.parseColor(if (active) "#04121A" else "#E9EBF2"))
        }
        sourcePill.text = MvApi.sourceLabel(source) + " ▴"
        updateLoginChip()
    }

    private fun setStatus(text: String) {
        statusView.text = text
        // 只有出错/加载时才把候选条顶出来，正常播放时不挡画面
        if (candidates.isEmpty() && listCard?.visibility != View.VISIBLE) {
            listCard?.visibility = View.VISIBLE
        }
    }

    // ---------------- 搜索与播放 ----------------

    private fun selectSource(id: String) {
        source = id
        paintChips()
        sourcePopup?.visibility = View.GONE
        if (keyword.isBlank()) return
        setStatus("正在 ${MvApi.sourceLabel(id)} 搜「$keyword」…")
        adapter.clear()
        adapter.notifyDataSetChanged()
        candidates = emptyList()
        streams = emptyList()
        current = null
        qualityButton.visibility = View.GONE
        Thread {
            val hits = runCatching { MvApi.search(id, keyword) }.getOrElse { emptyList() }
            runOnUiThread {
                candidates = hits
                adapter.clear()
                hits.forEach { candidate ->
                    val duration = formatDuration(candidate.durationSec)
                    adapter.add(
                        candidate.title + "\n" + MvApi.sourceLabel(candidate.source) +
                            " · " + candidate.artist + if (duration.isNotEmpty()) " · $duration" else "",
                    )
                }
                adapter.notifyDataSetChanged()
                if (hits.isEmpty()) {
                    setStatus("${MvApi.sourceLabel(id)} 没搜到，换一家片源试试")
                } else {
                    setStatus("${hits.size} 条候选 · 点「候选」换一条")
                    playCandidate(hits.first())
                    // 自动播成功就把候选条收起来，别挡画面
                    listCard?.postDelayed({ if (candidates.isNotEmpty()) listCard?.visibility = View.GONE }, 1200)
                }
            }
        }.start()
    }

    private fun playCandidate(candidate: MvApi.Candidate) {
        current = candidate
        setStatus("正在取「${candidate.title}」的播放地址…")
        Thread {
            val list = runCatching { MvApi.streams(candidate.source, candidate) }
                .getOrElse { emptyList() }
                .sortedByDescending { it.level }
            runOnUiThread {
                if (list.isEmpty()) {
                    setStatus("这条取不到播放地址（可能不是 MV，或平台限制了），换一条试试")
                    qualityButton.visibility = View.GONE
                } else {
                    streams = list
                    qualityIndex = 0
                    qualityButton.visibility = View.VISIBLE
                    playStream(0)
                }
            }
        }.start()
    }

    private fun playStream(index: Int) {
        val stream = streams.getOrNull(index) ?: return
        qualityIndex = index
        qualityButton.text = stream.label
        player.setMediaItem(MediaItem.fromUri(LoopbackProxy.wrap(stream.url)))
        player.prepare()
        player.playWhenReady = true
        current?.let { setStatus("正在播放：${it.title} · ${it.artist}") }
    }

    /** 适应（完整画面）→ 铺满（裁切填满）→ 拉伸（变形填满）。 */
    private fun applyResizeMode() {
        val mode = when (resizeMode) {
            1 -> androidx.media3.ui.AspectRatioFrameLayout.RESIZE_MODE_ZOOM
            2 -> androidx.media3.ui.AspectRatioFrameLayout.RESIZE_MODE_FILL
            else -> androidx.media3.ui.AspectRatioFrameLayout.RESIZE_MODE_FIT
        }
        playerView.resizeMode = mode
        resizeButton.text = when (resizeMode) {
            1 -> "铺满"
            2 -> "拉伸"
            else -> "适应"
        }
        resizeButton.setTextColor(Color.parseColor(if (resizeMode == 0) "#E9EBF2" else "#7DD3FC"))
    }

    private fun cycleResize() {
        resizeMode = (resizeMode + 1) % 3
        com.folialite.Prefs.mvResizeMode = resizeMode
        applyResizeMode()
    }

    private fun cycleQuality() {
        if (streams.size <= 1) return
        playStream((qualityIndex + 1) % streams.size)
    }

    private fun formatDuration(seconds: Int): String {
        if (seconds <= 0) return ""
        return fmt(seconds * 1000L)
    }

    private fun fmt(ms: Long): String {
        val total = (ms / 1000L).coerceAtLeast(0L)
        val h = total / 3600
        val m = (total % 3600) / 60
        val s = total % 60
        return if (h > 0) String.format("%d:%02d:%02d", h, m, s) else String.format("%d:%02d", m, s)
    }

    private fun dp(value: Int): Int = (value * resources.displayMetrics.density).toInt()
}