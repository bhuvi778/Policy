package com.policybhandar

/** Pure geometry shared by static image and moving reel text. */
internal object WatermarkGeometry {
  fun bounded(value: Double, fallback: Double, low: Double, high: Double): Double =
    if (value.isFinite()) value.coerceIn(low, high) else fallback

  fun tickerOffset(width: Float, textWidth: Float, presentationTimeUs: Long): Float {
    val period = (textWidth + width * 0.25f).coerceAtLeast(1f)
    val travelled = presentationTimeUs.coerceAtLeast(0).toDouble() / 1_000_000.0 * width / 7.0
    return -(travelled % period).toFloat()
  }
}
