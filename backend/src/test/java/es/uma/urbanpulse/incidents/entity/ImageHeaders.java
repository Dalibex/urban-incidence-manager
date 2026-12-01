package es.uma.urbanpulse.incidents.entity;

import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.charset.StandardCharsets;

/**
 * The headers of images, without their pixels, for the tests of the pixel limit (#344): a few dozen
 * bytes that declare any width and height.
 */
public final class ImageHeaders {

    private ImageHeaders() {}

    /** SOI, an APP0 segment, then a baseline frame header: no pixels. */
    public static byte[] jpeg(int width, int height) {
        var buffer = ByteBuffer.allocate(2 + 18 + 19).order(ByteOrder.BIG_ENDIAN);
        buffer.put((byte) 0xFF).put((byte) 0xD8);
        buffer.put((byte) 0xFF).put((byte) 0xE0).putShort((short) 16).put(new byte[14]);
        buffer.put((byte) 0xFF).put((byte) 0xC0).putShort((short) 17).put((byte) 8);
        buffer.putShort((short) height).putShort((short) width).put(new byte[10]);
        return buffer.array();
    }

    /** The signature and the IHDR chunk of a PNG: no pixels. */
    public static byte[] png(int width, int height) {
        var buffer = ByteBuffer.allocate(33).order(ByteOrder.BIG_ENDIAN);
        buffer.put(new byte[] {(byte) 0x89, 'P', 'N', 'G', 0x0D, 0x0A, 0x1A, 0x0A});
        buffer.putInt(13).put("IHDR".getBytes(StandardCharsets.US_ASCII));
        buffer.putInt(width).putInt(height).put(new byte[] {8, 2, 0, 0, 0}).putInt(0);
        return buffer.array();
    }

    /** A RIFF WebP whose first chunk is {@code chunk} with {@code data}. */
    public static byte[] webp(String chunk, byte[] data) {
        var buffer = ByteBuffer.allocate(20 + data.length).order(ByteOrder.LITTLE_ENDIAN);
        buffer.put("RIFF".getBytes(StandardCharsets.US_ASCII)).putInt(12 + data.length);
        buffer.put("WEBP".getBytes(StandardCharsets.US_ASCII));
        buffer.put(chunk.getBytes(StandardCharsets.US_ASCII)).putInt(data.length).put(data);
        return buffer.array();
    }

    /** An extended WebP (VP8X) whose canvas is {@code width} x {@code height}. */
    public static byte[] webpExtended(int width, int height) {
        var data = new byte[10];
        for (int i = 0; i < 3; i++) {
            data[4 + i] = (byte) ((width - 1) >> (8 * i));
            data[7 + i] = (byte) ((height - 1) >> (8 * i));
        }
        return webp("VP8X", data);
    }
}
