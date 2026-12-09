package com.marquee.firetv

import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Path
import android.os.Handler
import android.os.Looper
import android.util.AttributeSet
import android.view.View

class TvPointerView @JvmOverloads constructor(
    context: Context,
    attrs: AttributeSet? = null,
    defStyleAttr: Int = 0
) : View(context, attrs, defStyleAttr) {

    private val density = resources.displayMetrics.density
    private val mainHandler = Handler(Looper.getMainLooper())

    var pointerX: Float = -1f
        private set
    var pointerY: Float = -1f
        private set

    private var clickFeedbackActive = false
    private val clearClickRunnable = Runnable {
        clickFeedbackActive = false
        invalidate()
    }

    private val arrowPath = Path()

    private val fillPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = Color.WHITE
        style = Paint.Style.FILL
    }

    private val strokePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = 0xFF08080A.toInt()
        style = Paint.Style.STROKE
        strokeWidth = 2.2f * density
        strokeJoin = Paint.Join.ROUND
        strokeCap = Paint.Cap.ROUND
    }

    private val ringPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = 0xFFE50914.toInt()
        style = Paint.Style.STROKE
        strokeWidth = 2.5f * density
    }

    private val ringFillPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = 0x40E50914
        style = Paint.Style.FILL
    }

    init {
        isClickable = false
        isFocusable = false
        isFocusableInTouchMode = false
        importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_NO
    }

    override fun onSizeChanged(w: Int, h: Int, oldw: Int, oldh: Int) {
        super.onSizeChanged(w, h, oldw, oldh)
        ensureInitialized()
        clampPosition()
    }

    fun ensureInitialized() {
        if (width <= 0 || height <= 0) return
        if (pointerX < 0f || pointerY < 0f) {
            pointerX = width / 2f
            pointerY = height / 2f
        }
    }

    fun moveBy(dx: Float, dy: Float) {
        ensureInitialized()
        pointerX += dx
        pointerY += dy
        clampPosition()
        invalidate()
    }

    fun triggerClickFeedback() {
        mainHandler.removeCallbacks(clearClickRunnable)
        clickFeedbackActive = true
        invalidate()
        mainHandler.postDelayed(clearClickRunnable, 170L)
    }

    private fun clampPosition() {
        if (width <= 0 || height <= 0) return
        val margin = 4f * density
        pointerX = pointerX.coerceIn(margin, (width - margin).coerceAtLeast(margin))
        pointerY = pointerY.coerceIn(margin, (height - margin).coerceAtLeast(margin))
    }

    override fun onDraw(canvas: Canvas) {
        super.onDraw(canvas)
        if (visibility != VISIBLE || width <= 0 || height <= 0) return
        ensureInitialized()

        if (clickFeedbackActive) {
            val radius = 14f * density
            canvas.drawCircle(pointerX, pointerY, radius, ringFillPaint)
            canvas.drawCircle(pointerX, pointerY, radius, ringPaint)
        }

        val scale = density
        arrowPath.reset()
        arrowPath.moveTo(pointerX, pointerY)
        arrowPath.lineTo(pointerX, pointerY + 21f * scale)
        arrowPath.lineTo(pointerX + 5.8f * scale, pointerY + 15.5f * scale)
        arrowPath.lineTo(pointerX + 10.2f * scale, pointerY + 24f * scale)
        arrowPath.lineTo(pointerX + 13.5f * scale, pointerY + 22.4f * scale)
        arrowPath.lineTo(pointerX + 9.2f * scale, pointerY + 14f * scale)
        arrowPath.lineTo(pointerX + 16.5f * scale, pointerY + 13.5f * scale)
        arrowPath.close()

        canvas.drawPath(arrowPath, fillPaint)
        canvas.drawPath(arrowPath, strokePaint)
    }
}
