package es.uma.urbanpulse.incidents.entity;

import java.util.Optional;

/**
 * The width and height an image declares in its header, read without decoding it, for the pixel
 * limit of the evidence policy (ADR-0027): JPEG (its frame header), PNG ({@code IHDR}) and WebP
 * (the {@code VP8 }, {@code VP8L} or {@code VP8X} chunk).
 *
 * @param width in pixels
 * @param height in pixels
 */
public record ImageDimensions(long width, long height) {

    /**
     * The most pixels an image may have: the limit Cloudinary applies to an upload. A photo of the
     * mobile app (1920 px) has under 3 million.
     */
    public static final long MAX_PIXELS = 25_000_000L;

    private static final int PNG_IHDR_OFFSET = 12;
    private static final int PNG_WIDTH_OFFSET = 16;
    private static final int WEBP_CHUNK_OFFSET = 12;
    private static final int WEBP_DATA_OFFSET = 20;
    private static final int VP8L_SIGNATURE = 0x2F;
    private static final int FOURTEEN_BITS = 0x3FFF;

    /**
     * Width times height, or {@link Long#MAX_VALUE} when the product does not fit in a long: a PNG
     * may declare up to 2^32 - 1 pixels a side.
     */
    public long pixels() {
        try {
            return Math.multiplyExact(width, height);
        } catch (ArithmeticException e) {
            return Long.MAX_VALUE;
        }
    }

    public boolean isOverPixelLimit() {
        return pixels() > MAX_PIXELS;
    }

    /**
     * The dimensions of an image of an accepted type, or empty when its header cannot be read: a
     * damaged or truncated file, which the limit does not refuse by itself.
     */
    public static Optional<ImageDimensions> of(String contentType, byte[] bytes) {
        return switch (contentType) {
            case "image/jpeg" -> jpeg(bytes);
            case "image/png" -> png(bytes);
            case "image/webp" -> webp(bytes);
            default -> Optional.empty();
        };
    }

    private static Optional<ImageDimensions> png(byte[] bytes) {
        if (bytes.length < PNG_WIDTH_OFFSET + 8 || !hasAscii(bytes, PNG_IHDR_OFFSET, "IHDR")) {
            return Optional.empty();
        }
        return Optional.of(
                new ImageDimensions(
                        unsignedBigEndian(bytes, PNG_WIDTH_OFFSET, 4),
                        unsignedBigEndian(bytes, PNG_WIDTH_OFFSET + 4, 4)));
    }

    /** Walks the markers up to the first frame header (SOF0 to SOF15, but DHT, JPG and DAC). */
    private static Optional<ImageDimensions> jpeg(byte[] bytes) {
        int position = 2;
        while (position + 4 <= bytes.length) {
            if ((bytes[position] & 0xFF) != 0xFF) {
                return Optional.empty();
            }
            int marker = bytes[position + 1] & 0xFF;
            if (marker == 0xFF) {
                // A fill byte before the marker.
                position++;
                continue;
            }
            if (marker == 0x01 || (marker >= 0xD0 && marker <= 0xD8)) {
                // Markers without a length.
                position += 2;
                continue;
            }
            if (marker == 0xD9 || marker == 0xDA) {
                // The end of the image, or the scan, before any frame header.
                return Optional.empty();
            }
            int length = (int) unsignedBigEndian(bytes, position + 2, 2);
            if (isFrameHeader(marker)) {
                // Length (2), precision (1), height (2), width (2).
                if (position + 9 > bytes.length) {
                    return Optional.empty();
                }
                return Optional.of(
                        new ImageDimensions(
                                unsignedBigEndian(bytes, position + 7, 2),
                                unsignedBigEndian(bytes, position + 5, 2)));
            }
            if (length < 2) {
                return Optional.empty();
            }
            position += 2 + length;
        }
        return Optional.empty();
    }

    private static boolean isFrameHeader(int marker) {
        return marker >= 0xC0
                && marker <= 0xCF
                && marker != 0xC4
                && marker != 0xC8
                && marker != 0xCC;
    }

    /** The first chunk of a WebP: lossy ({@code VP8 }), lossless ({@code VP8L}) or extended. */
    private static Optional<ImageDimensions> webp(byte[] bytes) {
        int data = WEBP_DATA_OFFSET;
        if (hasAscii(bytes, WEBP_CHUNK_OFFSET, "VP8 ") && bytes.length >= data + 10) {
            // A frame tag (3), the start code 9D 01 2A (3), then 14 bits of width and of height.
            if ((bytes[data + 3] & 0xFF) != 0x9D
                    || (bytes[data + 4] & 0xFF) != 0x01
                    || (bytes[data + 5] & 0xFF) != 0x2A) {
                return Optional.empty();
            }
            return Optional.of(
                    new ImageDimensions(
                            unsignedLittleEndian(bytes, data + 6, 2) & FOURTEEN_BITS,
                            unsignedLittleEndian(bytes, data + 8, 2) & FOURTEEN_BITS));
        }
        if (hasAscii(bytes, WEBP_CHUNK_OFFSET, "VP8L") && bytes.length >= data + 5) {
            // A signature byte, then 14 bits of width - 1 and 14 bits of height - 1.
            if ((bytes[data] & 0xFF) != VP8L_SIGNATURE) {
                return Optional.empty();
            }
            long bits = unsignedLittleEndian(bytes, data + 1, 4);
            return Optional.of(
                    new ImageDimensions(
                            (bits & FOURTEEN_BITS) + 1, ((bits >> 14) & FOURTEEN_BITS) + 1));
        }
        if (hasAscii(bytes, WEBP_CHUNK_OFFSET, "VP8X") && bytes.length >= data + 10) {
            // Flags (1), reserved (3), then 24 bits of canvas width - 1 and of height - 1.
            return Optional.of(
                    new ImageDimensions(
                            unsignedLittleEndian(bytes, data + 4, 3) + 1,
                            unsignedLittleEndian(bytes, data + 7, 3) + 1));
        }
        return Optional.empty();
    }

    private static boolean hasAscii(byte[] bytes, int offset, String text) {
        if (bytes.length < offset + text.length()) {
            return false;
        }
        for (int i = 0; i < text.length(); i++) {
            if (bytes[offset + i] != text.charAt(i)) {
                return false;
            }
        }
        return true;
    }

    private static long unsignedBigEndian(byte[] bytes, int offset, int length) {
        long value = 0;
        for (int i = 0; i < length; i++) {
            value = (value << 8) | (bytes[offset + i] & 0xFF);
        }
        return value;
    }

    private static long unsignedLittleEndian(byte[] bytes, int offset, int length) {
        long value = 0;
        for (int i = length - 1; i >= 0; i--) {
            value = (value << 8) | (bytes[offset + i] & 0xFF);
        }
        return value;
    }
}
