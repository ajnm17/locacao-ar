package br.locacao.ar

import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.DashPathEffect
import android.graphics.Paint
import android.graphics.RectF
import android.view.View

/** Camada desenhada por cima da câmera: mira, cantos, linha do pé da parede e os pontos. */
class OverlayView(context: Context) : View(context) {
    class Mark(val x: Float, val y: Float, val r: Float, val fx: Float?, val fy: Float?, val color: Int, val label: String)
    class Seg(val x1: Float, val y1: Float, val x2: Float, val y2: Float, val color: Int)
    class Data(
        val aimOk: Boolean,
        val cornerA: FloatArray?,
        val base: FloatArray?,
        val posts: List<FloatArray>,
        val marks: List<Mark>,
        val segs: List<Seg>,
        val labels: Boolean
    )

    @Volatile var data: Data? = null
    private val d = resources.displayMetrics.density
    private val stroke = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.STROKE; strokeCap = Paint.Cap.ROUND }
    private val fill = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.FILL }
    private val text = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = Color.BLACK; textSize = 14f * resources.displayMetrics.density; isFakeBoldText = true }
    private val dash = DashPathEffect(floatArrayOf(10f, 8f), 0f)
    private val rect = RectF()

    override fun onDraw(c: Canvas) {
        val dt = data
        val cx = width / 2f
        val cy = height / 2f
        dt?.let { x ->
            x.base?.let {
                stroke.pathEffect = null; stroke.color = Color.rgb(234, 91, 12); stroke.strokeWidth = 5 * d
                c.drawLine(it[0], it[1], it[2], it[3], stroke)
            }
            stroke.color = Color.rgb(29, 95, 209); stroke.strokeWidth = 3 * d
            for (p in x.posts) c.drawLine(p[0], p[1], p[2], p[3], stroke)
            x.cornerA?.let { fill.color = Color.rgb(29, 95, 209); c.drawCircle(it[0], it[1], 7 * d, fill) }
            stroke.pathEffect = null; stroke.strokeWidth = 6 * d
            for (sg in x.segs) { stroke.color = sg.color; stroke.alpha = 200; c.drawLine(sg.x1, sg.y1, sg.x2, sg.y2, stroke) }
            stroke.alpha = 255
            for (m in x.marks) {
                stroke.color = m.color
                if (m.fx != null && m.fy != null) {
                    stroke.strokeWidth = 1.5f * d; stroke.pathEffect = dash
                    c.drawLine(m.fx, m.fy, m.x, m.y, stroke)
                }
                stroke.pathEffect = null; stroke.strokeWidth = 2.5f * d
                val r = m.r.coerceIn(6 * d, 80 * d)
                c.drawCircle(m.x, m.y, r, stroke)
                c.drawLine(m.x - 2 * r, m.y, m.x + 2 * r, m.y, stroke)
                c.drawLine(m.x, m.y - 2 * r, m.x, m.y + 2 * r, stroke)
                fill.color = Color.WHITE
                c.drawCircle(m.x, m.y, 2 * d, fill)
                if (x.labels) {
                    val tw = text.measureText(m.label)
                    val ty = m.y - 2 * r - 10 * d
                    rect.set(m.x - tw / 2 - 6 * d, ty - 18 * d, m.x + tw / 2 + 6 * d, ty + 4 * d)
                    fill.color = Color.argb(225, 255, 255, 255); c.drawRoundRect(rect, 6 * d, 6 * d, fill)
                    stroke.strokeWidth = 2 * d; c.drawRoundRect(rect, 6 * d, 6 * d, stroke)
                    c.drawText(m.label, m.x - tw / 2, ty - 1 * d, text)
                }
            }
        }
        // mira no centro da tela
        val ok = dt?.aimOk == true
        stroke.pathEffect = null; stroke.strokeWidth = 2.5f * d
        stroke.color = if (ok) Color.rgb(46, 204, 113) else Color.WHITE
        c.drawCircle(cx, cy, 16 * d, stroke)
        c.drawLine(cx - 28 * d, cy, cx - 6 * d, cy, stroke); c.drawLine(cx + 6 * d, cy, cx + 28 * d, cy, stroke)
        c.drawLine(cx, cy - 28 * d, cx, cy - 6 * d, stroke); c.drawLine(cx, cy + 6 * d, cx, cy + 28 * d, stroke)
    }
}
