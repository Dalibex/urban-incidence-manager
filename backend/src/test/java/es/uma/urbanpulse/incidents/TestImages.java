package es.uma.urbanpulse.incidents;

import java.awt.Color;
import java.awt.image.BufferedImage;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.UncheckedIOException;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.charset.StandardCharsets;
import java.util.zip.CRC32;
import javax.imageio.ImageIO;

/**
 * Small images generated in the tests of the thumbnails (#423), never real photos of people. Each
 * one has a left half and a right half of different colours, so a test can tell how it was turned.
 */
public final class TestImages {

    public static final Color LEFT = Color.RED;
    public static final Color RIGHT = Color.BLUE;

    private TestImages() {}

    /** A JPEG of this size, red on the left and blue on the right. */
    public static byte[] jpeg(int width, int height) {
        return write(halves(width, height, BufferedImage.TYPE_INT_RGB), "jpg");
    }

    /** A PNG of this size whose right half is transparent and whose left half is red. */
    public static byte[] transparentPng(int width, int height) {
        var image = new BufferedImage(width, height, BufferedImage.TYPE_INT_ARGB);
        for (int x = 0; x < width / 2; x++) {
            for (int y = 0; y < height; y++) {
                image.setRGB(x, y, LEFT.getRGB());
            }
        }
        return write(image, "png");
    }

    /**
     * The JPEG with an APP1 Exif segment right after its start, holding only the orientation tag,
     * in the byte order a camera chooses ({@code bigEndian} is "MM", otherwise "II").
     */
    public static byte[] withExifOrientation(byte[] jpeg, int orientation, boolean bigEndian) {
        var tiff = ByteBuffer.allocate(8 + 2 + 12 + 4);
        tiff.order(bigEndian ? ByteOrder.BIG_ENDIAN : ByteOrder.LITTLE_ENDIAN);
        tiff.put(bigEndian ? (byte) 'M' : (byte) 'I').put(bigEndian ? (byte) 'M' : (byte) 'I');
        tiff.putShort((short) 42).putInt(8); // the first IFD right after the header
        tiff.putShort((short) 1); // one entry
        tiff.putShort((short) 0x0112).putShort((short) 3).putInt(1); // orientation, SHORT, 1 value
        tiff.putShort((short) orientation).putShort((short) 0);
        tiff.putInt(0); // no next IFD
        byte[] exif = "Exif\0\0".getBytes(StandardCharsets.US_ASCII);
        int length = 2 + exif.length + tiff.capacity();
        var out = new ByteArrayOutputStream();
        out.write(jpeg, 0, 2); // start of image
        out.write(0xFF);
        out.write(0xE1);
        out.write(length >> 8);
        out.write(length & 0xFF);
        out.writeBytes(exif);
        out.writeBytes(tiff.array());
        out.write(jpeg, 2, jpeg.length - 2);
        return out.toByteArray();
    }

    /**
     * The start of a PNG whose header declares this size, with no pixels after it: reading its size
     * is cheap, decoding it is impossible.
     */
    public static byte[] pngDeclaring(int width, int height) {
        var header = ByteBuffer.allocate(4 + 13);
        header.put("IHDR".getBytes(StandardCharsets.US_ASCII));
        header.putInt(width).putInt(height);
        header.put((byte) 8).put((byte) 2).put((byte) 0).put((byte) 0).put((byte) 0);
        var crc = new CRC32();
        crc.update(header.array());
        var png = ByteBuffer.allocate(8 + 4 + header.capacity() + 4);
        png.put(new byte[] {(byte) 0x89, 'P', 'N', 'G', 0x0D, 0x0A, 0x1A, 0x0A});
        png.putInt(13).put(header.array()).putInt((int) crc.getValue());
        return png.array();
    }

    /** A file the server takes as WebP by its magic bytes; {@code ImageIO} cannot read it. */
    public static byte[] webp() {
        var bytes = new byte[64];
        System.arraycopy("RIFF".getBytes(StandardCharsets.US_ASCII), 0, bytes, 0, 4);
        System.arraycopy("WEBPVP8 ".getBytes(StandardCharsets.US_ASCII), 0, bytes, 8, 8);
        return bytes;
    }

    /** The decoded image, to check the size and the colours of a thumbnail. */
    public static BufferedImage read(byte[] image) {
        try {
            var decoded = ImageIO.read(new ByteArrayInputStream(image));
            if (decoded == null) {
                throw new IllegalArgumentException("Not an image ImageIO can read");
            }
            return decoded;
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
    }

    /** Whether two colours are close, allowing for the JPEG compression. */
    public static boolean isCloseTo(int rgb, Color expected) {
        var actual = new Color(rgb);
        return Math.abs(actual.getRed() - expected.getRed()) < 60
                && Math.abs(actual.getGreen() - expected.getGreen()) < 60
                && Math.abs(actual.getBlue() - expected.getBlue()) < 60;
    }

    private static BufferedImage halves(int width, int height, int type) {
        var image = new BufferedImage(width, height, type);
        for (int x = 0; x < width; x++) {
            int rgb = x < width / 2 ? LEFT.getRGB() : RIGHT.getRGB();
            for (int y = 0; y < height; y++) {
                image.setRGB(x, y, rgb);
            }
        }
        return image;
    }

    private static byte[] write(BufferedImage image, String format) {
        var out = new ByteArrayOutputStream();
        try {
            if (!ImageIO.write(image, format, out)) {
                throw new IllegalStateException("No writer for " + format);
            }
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
        return out.toByteArray();
    }
}
