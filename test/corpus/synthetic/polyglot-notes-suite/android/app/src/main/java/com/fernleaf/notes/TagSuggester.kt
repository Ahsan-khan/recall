package com.fernleaf.notes

import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONArray
import org.json.JSONObject

class TagSuggester(private val http: OkHttpClient, private val apiKey: String) {
    fun suggest(note: String): String {
        val body = JSONObject()
            .put("model", "gpt-5-mini")
            .put("messages", JSONArray()
                .put(JSONObject().put("role", "system").put("content", "Suggest up to three one-word tags for the note. Reply with the tags only, comma separated."))
                .put(JSONObject().put("role", "user").put("content", note)))
        val request = Request.Builder()
            .url("https://api.openai.com/v1/chat/completions")
            .header("Authorization", "Bearer $apiKey")
            .post(body.toString().toRequestBody("application/json".toMediaType()))
            .build()
        http.newCall(request).execute().use { return it.body!!.string() }
    }
}
