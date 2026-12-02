package com.policybhandar

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Typeface
import androidx.media3.common.OverlaySettings
import androidx.media3.common.util.UnstableApi
import androidx.media3.effect.BitmapOverlay
import androidx.media3.effect.StaticOverlaySettings
import kotlin.math.max
import kotlin.math.min

internal data class PersonalWatermarkSpec(
  val text: String, val x: Double = 0.5, val y: Double = 0.5,
  val size: Double = 0.055, val opacity: Double = 0.18,
  val color: String = "#111111", val diagonal: Boolean = true
)

internal object PersonalWatermarkPainter {
  fun paint(width: Int, spec: PersonalWatermarkSpec): Paint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
    color = runCatching { Color.parseColor(spec.color) }.getOrDefault(Color.BLACK)
    alpha = (WatermarkGeometry.bounded(spec.opacity, 0.18, 0.05, 0.6) * 255).toInt()
    typeface = Typeface.create(Typeface.DEFAULT, Typeface.BOLD)
    textSize = (width * WatermarkGeometry.bounded(spec.size, 0.055, 0.025, 0.1)).toFloat()
    val measured = measureText(spec.text)
    if (measured > width * 0.85f) textSize *= width * 0.85f / measured
  }

  fun draw(canvas: Canvas, width: Int, height: Int, spec: PersonalWatermarkSpec) {
    if (spec.text.isBlank()) return
    val paint = paint(width, spec).apply { textAlign = Paint.Align.CENTER }
    val half = paint.measureText(spec.text) / 2f
    val x = (width * WatermarkGeometry.bounded(spec.x, 0.5, 0.05, 0.95)).toFloat().coerceIn(half, max(half, width - half))
    val y = (height * WatermarkGeometry.bounded(spec.y, 0.5, 0.08, 0.8)).toFloat()
    canvas.save()
    // Personal text must never cover the lower disclaimer band or the footer.
    canvas.clipRect(0f, 0f, width.toFloat(), height * 0.8f)
    if (spec.diagonal) canvas.rotate(-25f, x, y)
    canvas.drawText(spec.text, x, y - (paint.ascent() + paint.descent()) / 2f, paint)
    canvas.restore()
  }
}

/** One small reusable bitmap, drawn for each presentation timestamp. No frame allocations. */
@androidx.annotation.OptIn(markerClass = [UnstableApi::class])
internal class PersonalWatermarkTicker(
  private val width: Int, height: Int, outputHeight: Int, private val spec: PersonalWatermarkSpec
) : BitmapOverlay() {
  private val paint = PersonalWatermarkPainter.paint(width, spec).apply { textAlign = Paint.Align.LEFT }
  private val stripHeight = (paint.descent() - paint.ascent() + 12f).toInt().coerceAtLeast(2)
  private val bitmap = Bitmap.createBitmap(width, stripHeight, Bitmap.Config.ARGB_8888)
  private val canvas = Canvas(bitmap)
  private val centreY = min(height * WatermarkGeometry.bounded(spec.y, 0.5, 0.08, 0.8).toFloat(), height * 0.8f - stripHeight / 2f)
  private val settings = StaticOverlaySettings.Builder()
    .setBackgroundFrameAnchor(0f, (1f - 2f * centreY / outputHeight).coerceIn(-1f, 1f)).build()

  override fun getBitmap(presentationTimeUs: Long): Bitmap {
    bitmap.eraseColor(Color.TRANSPARENT)
    val textWidth = paint.measureText(spec.text)
    val period = (textWidth + width * 0.25f).coerceAtLeast(1f)
    var x = WatermarkGeometry.tickerOffset(width.toFloat(), textWidth, presentationTimeUs)
    val baseline = stripHeight / 2f - (paint.ascent() + paint.descent()) / 2f
    while (x < width) { canvas.drawText(spec.text, x, baseline, paint); x += period }
    return bitmap
  }
  override fun getOverlaySettings(presentationTimeUs: Long): OverlaySettings = settings
  override fun release() { try { super.release() } finally { if (!bitmap.isRecycled) bitmap.recycle() } }
}
