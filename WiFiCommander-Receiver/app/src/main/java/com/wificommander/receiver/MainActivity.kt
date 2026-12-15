package com.wificommander.receiver

import android.app.Activity
import android.media.AudioAttributes
import android.media.AudioFormat
import android.media.AudioTrack
import android.os.Bundle
import android.view.Gravity
import android.view.WindowManager
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.SeekBar
import android.widget.TextView
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import okio.ByteString
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean

class MainActivity : Activity() {
    private val client by lazy {
        OkHttpClient.Builder()
            .readTimeout(0, TimeUnit.MILLISECONDS)
            .pingInterval(15, TimeUnit.SECONDS)
            .build()
    }
    private var socket: WebSocket? = null
    private var audioTrack: AudioTrack? = null
    private val connected = AtomicBoolean(false)
    private lateinit var status: TextView
    private lateinit var connectButton: Button
    private lateinit var volumeLabel: TextView
    private var volume = 0.85f

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        buildUi()
    }

    private fun buildUi() {
        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(28, 36, 28, 28)
            gravity = Gravity.CENTER_HORIZONTAL
            setBackgroundColor(0xFF07111F.toInt())
        }
        fun text(value: String, size: Float, color: Int, bold: Boolean = false) = TextView(this).apply {
            text = value; textSize = size; setTextColor(color)
            if (bold) setTypeface(typeface, android.graphics.Typeface.BOLD)
        }
        root.addView(text("WIFI COMMANDER", 13f, 0xFF29B6F6.toInt(), true))
        root.addView(text("AUDIO RECEIVER", 26f, 0xFFFFFFFF.toInt(), true).apply {
            setPadding(0, 8, 0, 26)
        })
        root.addView(text("Connect your phone to the same Wi-Fi network as your laptop.", 14f, 0xFFB8C7D9.toInt()))

        val ip = EditText(this).apply {
            hint = "Laptop IP address (e.g. 192.168.1.20)"
            setSingleLine(true); setTextColor(0xFFFFFFFF.toInt()); setHintTextColor(0xFF7890A8.toInt())
            setPadding(16, 14, 16, 14); setBackgroundColor(0xFF13243A.toInt())
            inputType = android.text.InputType.TYPE_CLASS_TEXT
        }
        val port = EditText(this).apply {
            hint = "Port (default 8765)"; setSingleLine(true); setText("8765")
            setTextColor(0xFFFFFFFF.toInt()); setHintTextColor(0xFF7890A8.toInt())
            setPadding(16, 14, 16, 14); setBackgroundColor(0xFF13243A.toInt())
            inputType = android.text.InputType.TYPE_CLASS_NUMBER
        }
        root.addView(ip, LinearLayout.LayoutParams(-1, -2).apply { topMargin = 22 })
        root.addView(port, LinearLayout.LayoutParams(-1, -2).apply { topMargin = 12 })

        connectButton = Button(this).apply {
            text = "CONNECT RECEIVER"
            setOnClickListener {
                if (connected.get()) disconnect() else connect(ip.text.toString().trim(), port.text.toString().trim())
            }
        }
        root.addView(connectButton, LinearLayout.LayoutParams(-1, -2).apply { topMargin = 20 })
        status = text("● DISCONNECTED", 14f, 0xFFFFC857.toInt(), true).apply {
            setPadding(0, 20, 0, 22)
        }
        root.addView(status)
        volumeLabel = text("PHONE SPEAKER VOLUME 85%", 13f, 0xFFB8C7D9.toInt(), true)
        root.addView(volumeLabel)
        val volumeBar = SeekBar(this).apply {
            max = 100; progress = 85
            setOnSeekBarChangeListener(object : SeekBar.OnSeekBarChangeListener {
                override fun onProgressChanged(seekBar: SeekBar?, progress: Int, fromUser: Boolean) {
                    volume = (progress / 100f).coerceIn(0f, 1f)
                    volumeLabel.text = "PHONE SPEAKER VOLUME ${progress}%"
                    audioTrack?.setVolume(volume)
                }
                override fun onStartTrackingTouch(seekBar: SeekBar?) {}
                override fun onStopTrackingTouch(seekBar: SeekBar?) {}
            })
        }
        root.addView(volumeBar, LinearLayout.LayoutParams(-1, -2))
        root.addView(text("Keep this screen open while receiving. Audio is streamed locally over your Wi-Fi; no cloud account is used.", 12f, 0xFF7890A8.toInt()).apply {
            setPadding(0, 28, 0, 0)
        })
        setContentView(root)
    }

    private fun connect(host: String, portText: String) {
        val port = portText.toIntOrNull()
        if (host.isBlank() || port == null || port !in 1..65535) {
            setStatus("Enter a valid laptop IP and port", false); return
        }
        setStatus("CONNECTING…", false)
        val request = Request.Builder().url("ws://$host:$port/audio").build()
        socket = client.newWebSocket(request, object : WebSocketListener() {
            override fun onOpen(webSocket: WebSocket, response: Response) {
                connected.set(true)
                runOnUiThread { connectButton.text = "DISCONNECT"; setStatus("● CONNECTED — READY", true) }
                startAudio()
            }
            override fun onMessage(webSocket: WebSocket, bytes: ByteString) {
                val data = bytes.toByteArray()
                val track = audioTrack ?: return
                var offset = 0
                while (offset < data.size) {
                    val written = track.write(data, offset, data.size - offset, AudioTrack.WRITE_BLOCKING)
                    if (written <= 0) break
                    offset += written
                }
            }
            override fun onMessage(webSocket: WebSocket, text: String) {}
            override fun onClosing(webSocket: WebSocket, code: Int, reason: String) { webSocket.close(code, reason) }
            override fun onClosed(webSocket: WebSocket, code: Int, reason: String) { onDisconnected("DISCONNECTED") }
            override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) {
                onDisconnected("CONNECTION FAILED: ${t.message ?: "check IP/port"}")
            }
        })
    }

    private fun startAudio() {
        val sampleRate = 16000
        val minBuffer = AudioTrack.getMinBufferSize(sampleRate, AudioFormat.CHANNEL_OUT_MONO, AudioFormat.ENCODING_PCM_16BIT)
        val bufferSize = maxOf(minBuffer, 4096)
        try {
            val track = AudioTrack.Builder()
                .setAudioAttributes(AudioAttributes.Builder()
                    .setUsage(AudioAttributes.USAGE_MEDIA)
                    .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                    .build())
                .setAudioFormat(AudioFormat.Builder()
                    .setSampleRate(sampleRate)
                    .setChannelMask(AudioFormat.CHANNEL_OUT_MONO)
                    .setEncoding(AudioFormat.ENCODING_PCM_16BIT)
                    .build())
                .setBufferSizeInBytes(bufferSize)
                .setTransferMode(AudioTrack.MODE_STREAM)
                .build()
            track.setVolume(volume)
            track.play()
            audioTrack = track
        } catch (e: Exception) {
            setStatus("AUDIO ERROR: ${e.message}", false)
        }
    }

    private fun onDisconnected(message: String) {
        connected.set(false)
        stopAudio()
        runOnUiThread { connectButton.text = "CONNECT RECEIVER"; setStatus(message, false) }
    }

    private fun disconnect() {
        socket?.close(1000, "User disconnected")
        socket = null
        onDisconnected("● DISCONNECTED")
    }

    private fun stopAudio() {
        try { audioTrack?.pause(); audioTrack?.flush(); audioTrack?.stop(); audioTrack?.release() } catch (_: Exception) {}
        audioTrack = null
    }

    private fun setStatus(message: String, isConnected: Boolean) {
        status.text = if (isConnected) message else "● $message"
        status.setTextColor(if (isConnected) 0xFF48E0A4.toInt() else 0xFFFFC857.toInt())
    }

    override fun onDestroy() {
        disconnect()
        client.dispatcher.executorService.shutdown()
        client.connectionPool.evictAll()
        super.onDestroy()
    }
}
