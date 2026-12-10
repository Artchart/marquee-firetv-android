package com.marquee.firetv

import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.os.Handler
import android.os.Looper
import android.util.AttributeSet
import android.view.View

/**
 * Remote-controlled "mouse" pointer drawn as a circle centred on the click point,
 * which reads better from the couch than a desktop arrow.
 */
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

    private val ringRadius = 15f * density
    private val dotRadius = 3.5f * density

    // Dark halo keeps the white ring visible on bright video frames
    private val haloPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = 0xD908080A.toInt()
        style = Paint.Style.STROKE
        strokeWidth = 6f * density
    }

    private val ringPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = Color.WHITE
        style = Paint.Style.STROKE
        strokeWidth = 3f * density
    }

    private val innerFillPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = 0x33FFFFFF
        style = Paint.Style.FILL
    }

    private val dotPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = Color.WHITE
        style = Paint.Style.FILL
    }

    private val dotOutlinePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = 0xE608080A.toInt()
        style = Paint.Style.STROKE
        strokeWidth = 1.5f * density
    }

    private val clickRingPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = 0xFFE50914.toInt()
        style = Paint.Style.STROKE
        strokeWidth = 3f * density
    }

    private val clickFillPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = 0x66E50914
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
            val r = ringRadius * 0.8f
            canvas.drawCircle(pointerX, pointerY, r, haloPaint)
            canvas.drawCircle(pointerX, pointerY, r, clickFillPaint)
            canvas.drawCircle(pointerX, pointerY, r, clickRingPaint)
        } else {
            canvas.drawCircle(pointerX, pointerY, ringRadius, haloPaint)
            canvas.drawCircle(pointerX, pointerY, ringRadius, innerFillPaint)
            canvas.drawCircle(pointerX, pointerY, ringRadius, ringPaint)
        }

        canvas.drawCircle(pointerX, pointerY, dotRadius, dotPaint)
        canvas.drawCircle(pointerX, pointerY, dotRadius, dotOutlinePaint)
    }
}
