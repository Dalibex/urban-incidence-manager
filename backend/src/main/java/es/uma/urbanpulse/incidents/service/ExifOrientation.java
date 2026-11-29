package es.uma.urbanpulse.incidents.service;

import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;

/**
 * Reads the EXIF orientation tag of a JPEG, which {@code ImageIO} ignores (#423). A phone often
 * stores a portrait photo as landscape pixels plus this tag. Only the first IFD of the APP1 {@code
 * Exif} segment is read; anything missing, damaged or out of bounds counts as {@value #NORMAL}.
 */
final class ExifOrientation {

    /** The image is stored as it is shown. */
    static final int NORMAL = 1;

    private static final int ORIENTATION_TAG = 0x0112;
    private static final int MARKER_PREFIX = 0xFF;
    private static final int APP1 = 0xE1;
    private static final int START_OF_SCAN = 0xDA;
    private static final byte[] EXIF_HEADER = "Exif\0\0".getBytes(StandardCharsets.US_ASCII);
    private static final int IFD_ENTRY_SIZE = 12;

    private ExifOrientation() {}

    /** The orientation, from 1 to 8, or {@value #NORMAL} if the content has none. */
    static int of(String contentType, byte[] content) {
        if (!"image/jpeg".equals(contentType)) {
            return NORMAL;
        }
        try {
            return read(content);
        } catch (IndexOutOfBoundsException e) {
            return NORMAL;
        }
    }

    private static int read(byte[] jpeg) {
        int offset = 2; // after the start of image
        while (offset + 4 <= jpeg.length) {
            if ((jpeg[offset] & 0xFF) != MARKER_PREFIX) {
                return NORMAL;
            }
            int marker = jpeg[offset + 1] & 0xFF;
            if (marker == START_OF_SCAN) {
                return NORMAL;
            }
            int length = ((jpeg[offset + 2] & 0xFF) << 8) | (jpeg[offset + 3] & 0xFF);
            int segment = offset + 4;
            if (marker == APP1
                    && length >= 2 + EXIF_HEADER.length
                    && Arrays.equals(
                            jpeg,
                            segment,
                            segment + EXIF_HEADER.length,
                            EXIF_HEADER,
                            0,
                            EXIF_HEADER.length)) {
                int tiff = segment + EXIF_HEADER.length;
                return orientationIn(
                        ByteBuffer.wrap(jpeg, tiff, offset + 2 + length - tiff).slice());
            }
            offset += 2 + length;
        }
        return NORMAL;
    }

    /** The orientation tag of the first IFD of a TIFF header. */
    private static int orientationIn(ByteBuffer tiff) {
        tiff.order(tiff.get(0) == 'I' ? ByteOrder.LITTLE_ENDIAN : ByteOrder.BIG_ENDIAN);
        int ifd = tiff.getInt(4);
        int entries = Short.toUnsignedInt(tiff.getShort(ifd));
        for (int i = 0; i < entries; i++) {
            int entry = ifd + 2 + i * IFD_ENTRY_SIZE;
            if (Short.toUnsignedInt(tiff.getShort(entry)) == ORIENTATION_TAG) {
                int value = Short.toUnsignedInt(tiff.getShort(entry + 8));
                return value >= 1 && value <= 8 ? value : NORMAL;
            }
        }
        return NORMAL;
    }
}
