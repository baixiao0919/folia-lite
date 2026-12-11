package com.folialite.mv

import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.graphics.drawable.GradientDrawable
import android.os.Bundle
import android.text.TextUtils
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.widget.ArrayAdapter
import android.widget.LinearLayout
import android.widget.ListView
import android.widget.TextView
import androidx.appcompat.app.AppCompatActivity
import androidx.media3.common.MediaItem
import androidx.media3.common.util.UnstableApi
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.ui.PlayerView
import com.folialite.net.LoopbackProxy

/**
 * MV 全屏播放：上面是画面，中间一排片源（酷狗 / 网易云 / QQ音乐 / B站），下面是同一首歌的候选。
 *
 * 点候选就地换过去；同一支 MV 的多个画质用右上角那颗按钮轮着切（从高到低排）。
 * 进来时按当前播放的歌名 + 歌手自动搜一次并播第一条 —— 也就是「点一下 MV 就能看」。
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
    private lateinit var adapter: ArrayAdapter<String>

    private val sourceChips = LinkedHashMap<String, TextView>()
    private var source = MvApi.KUGOU
    private var keyword = ""
    private var candidates: List<MvApi.Candidate> = emptyList()
    private var streams: List<MvApi.Stream> = emptyList()
    private var qualityIndex = 0
    private var current: MvApi.Candidate? = null

    /** 看 MV 时把歌停住，关掉 MV 再接着放（电脑端也是这个行为）。 */
    private var pausedMusic = false

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        // 全屏：MV 占满整块屏，状态栏和导航栏都收起来（下滑仍可临时唤出）。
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
        pausedMusic = com.folialite.feiniu.FeiniuPlayer.pauseForOverlay()
        player = ExoPlayer.Builder(this).build()
        buildUi()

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
            com.folialite.feiniu.FeiniuPlayer.resumeAfterOverlay()
        }
        super.onDestroy()
    }

    // ---------------- 界面 ----------------

    private fun buildUi() {
        // 整屏就是画面：控制条和候选列表压在上面，不再上下切块分屏。
        val root = android.widget.FrameLayout(this).apply {
            setBackgroundColor(Color.BLACK)
        }

        playerView = PlayerView(this).apply {
            useController = false
            setShowNextButton(false)
            setShowPreviousButton(false)
            setBackgroundColor(Color.BLACK)
        }
        playerView.player = player
        root.addView(playerView, android.widget.FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT,
        ))

        // 顶部：标题 + 画质 + 关闭，压在画面上（背景是一层从黑到透明的渐变）
        val topBar = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(dp(14), dp(18), dp(12), dp(10))
            background = GradientDrawable(
                GradientDrawable.Orientation.TOP_BOTTOM,
                intArrayOf(Color.parseColor("#CC000000"), Color.TRANSPARENT),
            )
        }
        titleView = TextView(this).apply {
            setTextColor(Color.WHITE)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 15f)
            maxLines = 1
            ellipsize = TextUtils.TruncateAt.END
        }
        topBar.addView(titleView, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))

        val playPause = chip("⏯").apply {
            setOnClickListener {
                if (player.isPlaying) player.pause() else player.play()
            }
        }
        topBar.addView(
            playPause,
            LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, dp(34)).apply { marginStart = dp(8) },
        )

        qualityButton = chip("画质").apply {
            setOnClickListener { cycleQuality() }
            visibility = View.GONE
        }
        topBar.addView(
            qualityButton,
            LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, dp(34)).apply { marginStart = dp(8) },
        )

        val close = chip("✕").apply { setOnClickListener { finish() } }
        topBar.addView(
            close,
            LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, dp(34)).apply { marginStart = dp(8) },
        )
        root.addView(topBar, android.widget.FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT,
        ).apply { gravity = Gravity.TOP })

        // 底部：片源 + 状态 + 候选，半透明压在画面下沿
        val bottom = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            background = GradientDrawable().apply {
                setColor(Color.parseColor("#E60B0B0F"))
                cornerRadius = dp(18).toFloat()
            }
            setPadding(0, dp(10), 0, 0)
        }

        val sourceRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            setPadding(dp(10), 0, dp(10), dp(2))
        }
        MvApi.SOURCES.forEach { id ->
            val item = chip(MvApi.sourceLabel(id)).apply { setOnClickListener { selectSource(id) } }
            sourceChips[id] = item
            sourceRow.addView(item, LinearLayout.LayoutParams(0, dp(34), 1f).apply {
                marginStart = dp(4)
                marginEnd = dp(4)
            })
        }
        bottom.addView(sourceRow)

        val headRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(dp(16), dp(6), dp(10), dp(2))
        }
        statusView = TextView(this).apply {
            setTextColor(Color.parseColor("#8B8F9E"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
            text = "正在搜…"
            maxLines = 1
            ellipsize = TextUtils.TruncateAt.END
        }
        headRow.addView(statusView, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        listToggle = chip("收起").apply { setOnClickListener { toggleList() } }
        headRow.addView(
            listToggle,
            LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, dp(30)).apply { marginStart = dp(8) },
        )
        bottom.addView(headRow)

        adapter = ArrayAdapter(this, android.R.layout.simple_list_item_1, ArrayList<String>())
        listView = ListView(this).apply {
            setBackgroundColor(Color.TRANSPARENT)
            setOnItemClickListener { _, _, position, _ ->
                candidates.getOrNull(position)?.let { playCandidate(it) }
            }
        }
        listView.adapter = adapter
        bottom.addView(listView, LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, dp(230),
        ))

        root.addView(bottom, android.widget.FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT,
        ).apply { gravity = Gravity.BOTTOM })

        // 点画面：控制条和列表一起隐/现，只留影
        playerView.setOnClickListener { toggleChrome(topBar, bottom) }

        setContentView(root)
        paintChips()
    }

    private var listToggle: TextView? = null
    private var chromeVisible = true

    private fun toggleList() {
        val showing = listView.visibility == View.VISIBLE
        listView.visibility = if (showing) View.GONE else View.VISIBLE
        listToggle?.text = if (showing) "候选" else "收起"
    }

    private fun toggleChrome(topBar: View, bottom: View) {
        chromeVisible = !chromeVisible
        val alpha = if (chromeVisible) 1f else 0f
        topBar.animate().alpha(alpha).setDuration(180).start()
        bottom.animate().alpha(alpha).setDuration(180).start()
    }

    private fun chip(text: String): TextView = TextView(this).apply {
        setText(text)
        setTextColor(Color.parseColor("#E6E8EF"))
        setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f)
        gravity = Gravity.CENTER
        setPadding(dp(12), 0, dp(12), 0)
        background = GradientDrawable().apply {
            cornerRadius = dp(17).toFloat()
            setColor(Color.parseColor("#16161D"))
            setStroke(dp(1), Color.parseColor("#26FFFFFF"))
        }
    }

    private fun paintChips() {
        sourceChips.forEach { (id, view) ->
            val active = id == source
            (view.background as? GradientDrawable)?.apply {
                setColor(if (active) Color.parseColor("#0EA5E9") else Color.parseColor("#16161D"))
                setStroke(dp(1), if (active) Color.TRANSPARENT else Color.parseColor("#26FFFFFF"))
            }
            view.setTextColor(if (active) Color.parseColor("#04121A") else Color.parseColor("#E6E8EF"))
        }
    }

    private fun setStatus(text: String) {
        statusView.text = text
    }

    // ---------------- 搜索与播放 ----------------

    private fun selectSource(id: String) {
        source = id
        paintChips()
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
                    setStatus("${hits.size} 条候选 · 点一条换过去")
                    playCandidate(hits.first())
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

    private fun cycleQuality() {
        if (streams.size <= 1) return
        playStream((qualityIndex + 1) % streams.size)
    }

    private fun formatDuration(seconds: Int): String {
        if (seconds <= 0) return ""
        val m = seconds / 60
        val s = seconds % 60
        return "$m:" + s.toString().padStart(2, '0')
    }

    private fun dp(value: Int): Int = (value * resources.displayMetrics.density).toInt()
}