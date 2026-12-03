package br.locacao.ar

import android.Manifest
import android.content.pm.PackageManager
import android.graphics.Color
import android.opengl.GLES20
import android.opengl.GLSurfaceView
import android.opengl.Matrix
import android.os.Bundle
import android.view.Gravity
import android.view.Surface
import android.view.ViewGroup
import android.view.WindowManager
import android.widget.Button
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Toast
import androidx.activity.ComponentActivity
import com.google.ar.core.ArCoreApk
import com.google.ar.core.Config
import com.google.ar.core.Plane
import com.google.ar.core.Session
import com.google.ar.core.TrackingState
import org.json.JSONObject
import java.util.Locale
import javax.microedition.khronos.egl.EGLConfig
import javax.microedition.khronos.opengles.GL10
import kotlin.math.hypot

/**
 * Tela de AR (ARCore). O usuário mira a cruz no pé da parede no canto A e depois no canto B.
 * Com isso a parede fica definida no espaço e os pontos são desenhados em escala real.
 */
class ArActivity : ComponentActivity(), GLSurfaceView.Renderer {
    private class P(val id: Int, val s: Float, val h: Float, val color: Int, val label: String)

    private lateinit var glView: GLSurfaceView
    private lateinit var overlay: OverlayView
    private lateinit var status: TextView
    private lateinit var btnMark: Button
    private var session: Session? = null
    private var installRequested = false
    private val bg = BackgroundRenderer()
    private var vw = 1
    private var vh = 1

    private var wallName = ""
    private var wallLen = 0f
    private class Ln(val s1: Float, val h1: Float, val s2: Float, val h2: Float, val color: Int)
    private val pts = ArrayList<P>()
    private val lns = ArrayList<Ln>()

    @Volatile private var step = 0 // 0 = falta A, 1 = falta B, 2 = alinhado
    @Volatile private var markRequested = false
    @Volatile private var showLabels = true
    private var cornerA: FloatArray? = null
    private var dir: FloatArray? = null
    private var floorY: Float? = null
    private var lastStatus = ""

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        try {
            val o = JSONObject(intent.getStringExtra("wall") ?: "{}")
            wallName = o.optString("name", "Parede")
            wallLen = o.optDouble("L", 0.0).toFloat()
            val a = o.optJSONArray("pts")
            if (a != null) for (i in 0 until a.length()) {
                val p = a.getJSONObject(i)
                val col = try { Color.parseColor(p.optString("c", "#546e7a")) } catch (e: Exception) { Color.GRAY }
                pts.add(P(p.optInt("id"), p.optDouble("s").toFloat(), p.optDouble("hl").toFloat(), col, p.optString("t", "#" + p.optInt("id"))))
            }
            val ls = o.optJSONArray("lines")
            if (ls != null) for (i in 0 until ls.length()) {
                val l = ls.getJSONObject(i)
                val col = try { Color.parseColor(l.optString("c", "#0288d1")) } catch (e: Exception) { Color.BLUE }
                lns.add(Ln(l.optDouble("s1").toFloat(), l.optDouble("h1").toFloat(), l.optDouble("s2").toFloat(), l.optDouble("h2").toFloat(), col))
            }
        } catch (e: Exception) {
            Toast.makeText(this, "Dados da parede inválidos", Toast.LENGTH_LONG).show(); finish(); return
        }

        val root = FrameLayout(this)
        glView = GLSurfaceView(this).apply {
            preserveEGLContextOnPause = true
            setEGLContextClientVersion(2)
            setEGLConfigChooser(8, 8, 8, 8, 16, 0)
            setRenderer(this@ArActivity)
            renderMode = GLSurfaceView.RENDERMODE_CONTINUOUSLY
        }
        overlay = OverlayView(this)
        val dp = resources.displayMetrics.density
        status = TextView(this).apply {
            setTextColor(Color.WHITE); textSize = 16f
            setBackgroundColor(Color.argb(185, 0, 0, 0))
            setPadding((14 * dp).toInt(), (12 * dp).toInt(), (14 * dp).toInt(), (12 * dp).toInt())
        }
        val bar = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER }
        fun button(t: String, f: () -> Unit) = Button(this).apply { text = t; isAllCaps = false; textSize = 16f; setOnClickListener { f() } }
        btnMark = button("Marcar canto A") { markRequested = true }
        bar.addView(btnMark)
        bar.addView(button("Realinhar") { realign() })
        bar.addView(button("Rótulos") { showLabels = !showLabels })
        bar.addView(button("Voltar") { finish() })
        val mp = ViewGroup.LayoutParams.MATCH_PARENT
        val wc = ViewGroup.LayoutParams.WRAP_CONTENT
        root.addView(glView, FrameLayout.LayoutParams(mp, mp))
        root.addView(overlay, FrameLayout.LayoutParams(mp, mp))
        root.addView(status, FrameLayout.LayoutParams(mp, wc, Gravity.TOP).apply { setMargins((10 * dp).toInt(), (36 * dp).toInt(), (10 * dp).toInt(), 0) })
        root.addView(bar, FrameLayout.LayoutParams(mp, wc, Gravity.BOTTOM).apply { setMargins(0, 0, 0, (28 * dp).toInt()) })
        setContentView(root)
        setStatus("$wallName (${fmt(wallLen)} m). Aponte o celular para o piso e movimente devagar até a cruz ficar verde.")
    }

    private fun realign() {
        step = 0; cornerA = null; dir = null
        btnMark.text = "Marcar canto A"; btnMark.isEnabled = true
        setStatus("Mire a cruz no pé da parede, no canto A (esquerdo), e toque em Marcar.")
    }

    override fun onResume() {
        super.onResume()
        if (session == null) {
            try {
                when (ArCoreApk.getInstance().requestInstall(this, !installRequested)) {
                    ArCoreApk.InstallStatus.INSTALL_REQUESTED -> { installRequested = true; return }
                    else -> {}
                }
                if (checkSelfPermission(Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED) {
                    requestPermissions(arrayOf(Manifest.permission.CAMERA), 1); return
                }
                val s = Session(this)
                val c = Config(s)
                c.planeFindingMode = Config.PlaneFindingMode.HORIZONTAL_AND_VERTICAL
                c.updateMode = Config.UpdateMode.LATEST_CAMERA_IMAGE
                c.focusMode = Config.FocusMode.AUTO
                s.configure(c)
                session = s
            } catch (e: Exception) {
                setStatus("Não foi possível iniciar o ARCore: ${e.message}"); return
            }
        }
        try { session?.resume() } catch (e: Exception) { setStatus("Câmera indisponível: ${e.message}"); session = null; return }
        glView.onResume()
    }

    override fun onPause() {
        super.onPause()
        if (::glView.isInitialized) glView.onPause()
        session?.pause()
    }

    override fun onDestroy() {
        super.onDestroy()
        session?.close(); session = null
    }

    override fun onRequestPermissionsResult(code: Int, perms: Array<String>, res: IntArray) {
        super.onRequestPermissionsResult(code, perms, res)
        if (res.isEmpty() || res[0] != PackageManager.PERMISSION_GRANTED) {
            Toast.makeText(this, "O AR precisa da câmera.", Toast.LENGTH_LONG).show(); finish()
        }
    }

    // ---------- OpenGL ----------
    override fun onSurfaceCreated(gl: GL10?, config: EGLConfig?) {
        GLES20.glClearColor(0f, 0f, 0f, 1f)
        bg.create()
    }

    override fun onSurfaceChanged(gl: GL10?, width: Int, height: Int) {
        GLES20.glViewport(0, 0, width, height)
        vw = width; vh = height
        session?.setDisplayGeometry(Surface.ROTATION_0, width, height)
    }

    private val view = FloatArray(16)
    private val proj = FloatArray(16)
    private val vp = FloatArray(16)

    override fun onDrawFrame(gl: GL10?) {
        GLES20.glClear(GLES20.GL_COLOR_BUFFER_BIT or GLES20.GL_DEPTH_BUFFER_BIT)
        val s = session ?: return
        s.setDisplayGeometry(Surface.ROTATION_0, vw, vh)
        s.setCameraTextureName(bg.textureId)
        val frame = try { s.update() } catch (e: Exception) { return }
        bg.draw(frame)
        val cam = frame.camera
        if (cam.trackingState != TrackingState.TRACKING) {
            overlay.data = null; overlay.postInvalidate()
            setStatus("Rastreamento perdido. Movimente o celular devagar, com boa luz, mostrando o piso.")
            return
        }
        // piso = plano horizontal mais baixo encontrado (fixado depois que o canto A é marcado)
        if (step == 0) {
            var lowest: Float? = null
            for (pl in s.getAllTrackables(Plane::class.java)) {
                if (pl.trackingState == TrackingState.TRACKING && pl.type == Plane.Type.HORIZONTAL_UPWARD_FACING && pl.subsumedBy == null) {
                    val y = pl.centerPose.ty()
                    if (lowest == null || y < lowest) lowest = y
                }
            }
            if (lowest != null) floorY = lowest
        }
        // ponto mirado: raio do centro da tela até o plano do piso
        val pose = cam.displayOrientedPose
        val z = pose.zAxis
        val o = floatArrayOf(pose.tx(), pose.ty(), pose.tz())
        val d = floatArrayOf(-z[0], -z[1], -z[2])
        var aim: FloatArray? = null
        val fy = floorY
        if (fy != null && d[1] < -0.05f) {
            val t = (fy - o[1]) / d[1]
            if (t > 0f && t < 15f) aim = floatArrayOf(o[0] + d[0] * t, fy, o[2] + d[2] * t)
        }
        if (step < 2 && fy == null) setStatus("Procurando o piso... movimente o celular devagar mostrando o chão.")
        else if (step == 0 && lastStatus.startsWith("Procurando")) setStatus("Piso encontrado. Mire a cruz no pé da parede, no canto A (esquerdo), e toque em Marcar.")
        if (markRequested) { markRequested = false; mark(aim) }

        cam.getProjectionMatrix(proj, 0, 0.05f, 100f)
        cam.getViewMatrix(view, 0)
        Matrix.multiplyMM(vp, 0, proj, 0, view, 0)

        val a = cornerA
        val u = dir
        val marks = ArrayList<OverlayView.Mark>()
        val posts = ArrayList<FloatArray>()
        val segs = ArrayList<OverlayView.Seg>()
        var base: FloatArray? = null
        if (a != null && u != null) {
            val p0 = project(world(a, u, 0f, 0f)); val p1 = project(world(a, u, wallLen, 0f))
            if (p0 != null && p1 != null) base = floatArrayOf(p0[0], p0[1], p1[0], p1[1])
            for (sx in floatArrayOf(0f, wallLen)) {
                val q0 = project(world(a, u, sx, 0f)); val q1 = project(world(a, u, sx, 0.6f))
                if (q0 != null && q1 != null) posts.add(floatArrayOf(q0[0], q0[1], q1[0], q1[1]))
            }
            for (l in lns) {
                val q0 = project(world(a, u, l.s1, l.h1)); val q1 = project(world(a, u, l.s2, l.h2))
                if (q0 != null && q1 != null) segs.add(OverlayView.Seg(q0[0], q0[1], q1[0], q1[1], l.color))
            }
            for (p in pts) {
                val c = project(world(a, u, p.s, p.h)) ?: continue
                val e = project(world(a, u, p.s + 0.04f, p.h))
                val r = if (e != null) hypot(e[0] - c[0], e[1] - c[1]) else 12f
                val f = project(world(a, u, p.s, 0f))
                marks.add(OverlayView.Mark(c[0], c[1], r, f?.get(0), f?.get(1), p.color, p.label))
            }
        }
        val ap = if (a != null && step < 2) project(a) else null
        overlay.data = OverlayView.Data(aim != null, ap, base, posts, marks, segs, showLabels)
        overlay.postInvalidate()
    }

    private fun mark(aim: FloatArray?) {
        if (aim == null) { setStatus("Ainda não achei o piso nesse ponto. Mostre mais o chão e mire a cruz no pé da parede."); return }
        when (step) {
            0 -> {
                cornerA = aim; step = 1
                runOnUiThread { btnMark.text = "Marcar canto B" }
                setStatus("Canto A marcado. Agora mire o pé da parede no canto B (direito) e toque em Marcar.")
            }
            1 -> {
                val a = cornerA ?: return
                val dx = aim[0] - a[0]
                val dz = aim[2] - a[2]
                val meas = hypot(dx, dz)
                if (meas < 0.2f) { setStatus("O canto B está muito perto do A. Mire o outro canto da parede."); return }
                dir = floatArrayOf(dx / meas, 0f, dz / meas); step = 2
                val diff = (meas - wallLen) * 100f
                runOnUiThread { btnMark.text = "Alinhado"; btnMark.isEnabled = false }
                setStatus(
                    "Alinhado. Medido ${fmt(meas)} m, projeto ${fmt(wallLen)} m (diferença ${if (diff >= 0) "+" else ""}${fmt(diff, 0)} cm). " +
                        (if (kotlin.math.abs(diff) > 5) "Diferença grande: confira os cantos e realinhe. " else "") +
                        "Confira se a linha laranja está no pé da parede."
                )
            }
        }
    }

    private fun world(a: FloatArray, u: FloatArray, s: Float, h: Float) = floatArrayOf(a[0] + u[0] * s, a[1] + h, a[2] + u[2] * s)

    private val tmpIn = FloatArray(4)
    private val tmpOut = FloatArray(4)
    private fun project(p: FloatArray): FloatArray? {
        tmpIn[0] = p[0]; tmpIn[1] = p[1]; tmpIn[2] = p[2]; tmpIn[3] = 1f
        Matrix.multiplyMV(tmpOut, 0, vp, 0, tmpIn, 0)
        if (tmpOut[3] <= 0.01f) return null
        val x = tmpOut[0] / tmpOut[3]
        val y = tmpOut[1] / tmpOut[3]
        return floatArrayOf((x + 1f) / 2f * vw, (1f - y) / 2f * vh)
    }

    private fun setStatus(t: String) {
        if (t == lastStatus) return
        lastStatus = t
        runOnUiThread { status.text = t }
    }

    private fun fmt(v: Float, d: Int = 2) = String.format(Locale("pt", "BR"), "%.${d}f", v)
}
