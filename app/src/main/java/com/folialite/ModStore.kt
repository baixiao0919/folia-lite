package com.folialite

import android.content.Context
import android.net.Uri
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.util.zip.ZipInputStream

/**
 * Installed mod packages. Only client-side visualizer/background registrations are supported;
 * packages with a Node `main` entry are kept but flagged so the UI can hide them.
 */
object ModStore {
    fun root(context: Context): File = File(context.filesDir, "mods").apply { mkdirs() }

    fun listJson(context: Context): String {
        val array = JSONArray()
        root(context).listFiles()?.filter { it.isDirectory }?.forEach { dir ->
            val manifest = File(dir, "mod.json")
            if (!manifest.exists()) return@forEach
            runCatching {
                val json = JSONObject(manifest.readText())
                array.put(JSONObject().apply {
                    put("dir", dir.name)
                    put("id", json.optString("id", dir.name))
                    put("name", json.optString("name", dir.name))
                    put("version", json.optString("version", ""))
                    put("author", json.optString("author", ""))
                    put("description", json.optString("description", ""))
                    put("client", json.optString("client", ""))
                    put("main", json.optString("main", ""))
                    put("hasMain", json.optString("main").isNotBlank())
                })
            }
        }
        return array.toString()
    }

    fun remove(context: Context, id: String) {
        val dir = root(context).listFiles()?.firstOrNull { dir ->
            dir.isDirectory && runCatching {
                JSONObject(File(dir, "mod.json").readText()).optString("id") == id
            }.getOrDefault(false)
        }
        dir?.deleteRecursively()
    }

    fun importZip(context: Context, uri: Uri): JSONObject {
        val temp = File(context.cacheDir, "mod-import-${System.nanoTime()}.zip")
        runCatching {
            context.contentResolver.openInputStream(uri)?.use { input ->
                temp.outputStream().use { output -> input.copyTo(output) }
            } ?: error("无法读取 zip")
        }.onFailure {
            temp.delete()
            return JSONObject().put("ok", false).put("error", it.message ?: "导入失败")
        }

        var manifestId = ""
        runCatching {
            ZipInputStream(temp.inputStream()).use { zip ->
                val targetRoot = root(context)
                while (true) {
                    val entry = zip.nextEntry ?: break
                    val name = entry.name.replace('\\', '/')
                    if (name.startsWith("/") || name.contains("..")) continue
                    val file = File(targetRoot, name)
                    if (entry.isDirectory) {
                        file.mkdirs()
                    } else {
                        file.parentFile?.mkdirs()
                        file.outputStream().use { output -> zip.copyTo(output) }
                    }
                }
            }
            // Find a mod.json one or two directories down (zip may contain a wrapper folder).
            val manifests = root(context).walkTopDown().filter { it.isFile && it.name == "mod.json" }.toList()
            val manifest = manifests.firstOrNull() ?: error("mod.json 不存在")
            val json = JSONObject(manifest.readText())
            manifestId = json.optString("id", manifest.parentFile?.name.orEmpty())
            if (manifestId.isBlank()) error("mod.json 缺少 id")
            // Normalize to mods/<dir> when the zip had a wrapper folder.
            val dir = manifest.parentFile!!
            if (dir.parentFile != root(context)) {
                val target = File(root(context), manifestId)
                if (target.exists()) target.deleteRecursively()
                dir.copyRecursively(target, overwrite = true)
                dir.deleteRecursively()
            }
        }.onFailure {
            temp.delete()
            return JSONObject().put("ok", false).put("error", it.message ?: "解压失败")
        }
        temp.delete()
        return JSONObject().put("ok", true).put("id", manifestId)
    }
}
