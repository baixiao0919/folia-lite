package com.folialite.feiniu

import java.net.Inet4Address
import java.net.InetSocketAddress
import java.net.NetworkInterface
import java.net.Socket
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

/**
 * 局域网里找飞牛。
 *
 * 官方 App 的「发现局域网内服务器」是它自己那套广播协议，协议没公开；这里用最笨但最稳的办法：
 * 拿到本机在 Wi-Fi 上的 IPv4，按 /24 逐个探 5666（飞牛的 Web 网关端口），能连上的就是这个网段里的
 * 候选。250 个地址、32 个并发、每个 300ms 超时，一般两三秒出结果。
 *
 * 找到的只是「这个 IP 上 5666 有人 listen」，不代表它一定是飞牛——所以结果只用来预填地址，
 * 真正的判定仍然交给登录那一步（接口不对会明确报错）。
 */
object FeiniuDiscovery {

    private const val PORT = 5666
    private const val CONNECT_TIMEOUT_MS = 300
    private const val WORKERS = 32

    /** 本机在局域网里的 IPv4（优先 Wi-Fi 网卡），拿不到就返回 null。 */
    fun localIpv4(): String? {
        val candidates = ArrayList<Pair<Int, String>>()
        runCatching {
            NetworkInterface.getNetworkInterfaces().toList().forEach { nic ->
                if (!nic.isUp || nic.isLoopback) return@forEach
                val name = nic.name.lowercase()
                val rank = when {
                    name.startsWith("wlan") || name.startsWith("ap") -> 0
                    name.startsWith("eth") -> 1
                    name.contains("rmnet") || name.contains("cellular") -> 9
                    else -> 5
                }
                nic.inetAddresses.toList().forEach { address ->
                    if (address is Inet4Address && !address.isLoopbackAddress) {
                        val host = address.hostAddress ?: return@forEach
                        if (host.startsWith("169.254.")) return@forEach
                        candidates.add(rank to host)
                    }
                }
            }
        }
        return candidates.sortedBy { it.first }.firstOrNull()?.second
    }

    /** 扫一遍 /24，返回 `http://ip:5666` 形式的地址，先扫到的排前面。 */
    fun scan(timeoutMs: Long = 6000): List<String> {
        val local = localIpv4() ?: return emptyList()
        val prefix = local.substringBeforeLast('.', "")
        if (prefix.isEmpty()) return emptyList()
        val pool = Executors.newFixedThreadPool(WORKERS)
        val found = java.util.Collections.synchronizedList(ArrayList<String>())
        val deadline = System.currentTimeMillis() + timeoutMs
        try {
            for (octet in 1..254) {
                val host = "$prefix.$octet"
                if (host == local) continue
                pool.execute {
                    if (System.currentTimeMillis() > deadline) return@execute
                    val ok = runCatching {
                        Socket().use { socket ->
                            socket.connect(InetSocketAddress(host, PORT), CONNECT_TIMEOUT_MS)
                        }
                        true
                    }.getOrDefault(false)
                    if (ok) found.add("http://$host:$PORT")
                }
            }
            pool.shutdown()
            pool.awaitTermination(timeoutMs, TimeUnit.MILLISECONDS)
        } catch (_: Exception) {
            // 扫到一半失败也把已经找到的交出去
        }
        return found.toList()
    }
}