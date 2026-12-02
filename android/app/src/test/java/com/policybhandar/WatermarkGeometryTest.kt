package com.policybhandar

import org.junit.Assert.*
import org.junit.Test

class WatermarkGeometryTest {
  @Test fun malformedAndOutOfBoundsCoordinatesCannotEscapeTheSafeArea() {
    assertEquals(0.5, WatermarkGeometry.bounded(Double.NaN, 0.5, 0.05, 0.95), 0.0)
    assertEquals(0.18, WatermarkGeometry.bounded(Double.POSITIVE_INFINITY, 0.18, 0.05, 0.6), 0.0)
    assertEquals(0.05, WatermarkGeometry.bounded(-2.0, 0.5, 0.05, 0.95), 0.0)
    assertEquals(0.8, WatermarkGeometry.bounded(4.0, 0.5, 0.08, 0.8), 0.0)
  }
  @Test fun tickerMovesLeftAndWrapsWithoutLosingAllCopiesOfTheText() {
    val width = 1000f; val textWidth = 750f
    assertEquals(0f, WatermarkGeometry.tickerOffset(width, textWidth, 0), 0.01f)
    assertEquals(-500f, WatermarkGeometry.tickerOffset(width, textWidth, 3_500_000), 0.01f)
    assertEquals(0f, WatermarkGeometry.tickerOffset(width, textWidth, 7_000_000), 0.01f)
    assertEquals(0f, WatermarkGeometry.tickerOffset(width, textWidth, -1000), 0.01f)
    for (timestamp in 0L..70_000_000L step 170_000L) {
      val x = WatermarkGeometry.tickerOffset(width, textWidth, timestamp)
      assertTrue(x <= 0f && x > -1000f)
    }
  }
}
