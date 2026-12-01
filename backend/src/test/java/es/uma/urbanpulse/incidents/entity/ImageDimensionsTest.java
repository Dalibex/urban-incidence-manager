package es.uma.urbanpulse.incidents.entity;

import static org.assertj.core.api.Assertions.assertThat;

import java.awt.image.BufferedImage;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.util.Arrays;
import javax.imageio.ImageIO;
import org.junit.jupiter.api.Test;

/**
 * {@link ImageDimensions}: the width and height of a JPEG, a PNG and the three kinds of WebP, read
 * from the header only, and the pixel limit of ADR-0027 (#344).
 */
class ImageDimensionsTest {

    @Test
    void readsARealJpegAndPng() throws IOException {
        assertThat(ImageDimensions.of("image/jpeg", encoded("jpg", 300, 200)))
                .contains(new ImageDimensions(300, 200));
        assertThat(ImageDimensions.of("image/png", encoded("png", 40, 70)))
                .contains(new ImageDimensions(40, 70));
    }

    @Test
    void readsTheFrameHeaderOfAJpegAfterOtherSegments() {
        assertThat(ImageDimensions.of("image/jpeg", ImageHeaders.jpeg(6000, 5000)))
                .contains(new ImageDimensions(6000, 5000));
    }

    @Test
    void readsTheHeaderOfAPngWithoutItsPixels() {
        assertThat(ImageDimensions.of("image/png", ImageHeaders.png(5001, 5000)))
                .contains(new ImageDimensions(5001, 5000));
    }

    @Test
    void readsALossyWebp() {
        var data = new byte[10];
        data[3] = (byte) 0x9D;
        data[4] = 0x01;
        data[5] = 0x2A;
        littleEndian(data, 6, 1920, 2);
        littleEndian(data, 8, 1080, 2);

        assertThat(ImageDimensions.of("image/webp", ImageHeaders.webp("VP8 ", data)))
                .contains(new ImageDimensions(1920, 1080));
    }

    @Test
    void readsALosslessWebp() {
        var data = new byte[5];
        data[0] = 0x2F;
        long bits = (1023L - 1) | ((767L - 1) << 14);
        littleEndian(data, 1, bits, 4);

        assertThat(ImageDimensions.of("image/webp", ImageHeaders.webp("VP8L", data)))
                .contains(new ImageDimensions(1023, 767));
    }

    @Test
    void readsAnExtendedWebpOverTheLimitOfTheOtherKinds() {
        var data = new byte[10];
        littleEndian(data, 4, 6000 - 1, 3);
        littleEndian(data, 7, 5000 - 1, 3);

        var dimensions = ImageDimensions.of("image/webp", ImageHeaders.webp("VP8X", data));

        assertThat(dimensions).contains(new ImageDimensions(6000, 5000));
        assertThat(dimensions.orElseThrow().isOverPixelLimit()).isTrue();
    }

    @Test
    void theLimitIs25MegapixelsIncluded() {
        assertThat(new ImageDimensions(5000, 5000).isOverPixelLimit()).isFalse();
        assertThat(new ImageDimensions(5001, 5000).isOverPixelLimit()).isTrue();
    }

    @Test
    void aHeaderThatCannotBeReadHasNoDimensions() {
        assertThat(
                        ImageDimensions.of(
                                "image/jpeg", new byte[] {(byte) 0xFF, (byte) 0xD8, (byte) 0xFF}))
                .isEmpty();
        assertThat(ImageDimensions.of("image/png", new byte[] {(byte) 0x89, 'P', 'N', 'G'}))
                .isEmpty();
        assertThat(ImageDimensions.of("image/webp", ImageHeaders.webp("VP8 ", new byte[2])))
                .isEmpty();
    }

    @Test
    void aMalformedJpegHasNoDimensions() {
        // A byte that is not a marker where one must start.
        var notAMarker = ImageHeaders.jpeg(100, 100);
        notAMarker[2] = 0x00;
        // A segment whose length is under the two bytes of the length itself.
        var shortSegment = ImageHeaders.jpeg(100, 100);
        shortSegment[5] = 1;
        // A frame header cut before its width.
        var truncated = Arrays.copyOf(ImageHeaders.jpeg(100, 100), 2 + 18 + 6);

        assertThat(ImageDimensions.of("image/jpeg", notAMarker)).isEmpty();
        assertThat(ImageDimensions.of("image/jpeg", shortSegment)).isEmpty();
        assertThat(ImageDimensions.of("image/jpeg", truncated)).isEmpty();
    }

    @Test
    void aPngDeclaringMorePixelsThanALongHoldsIsOverTheLimit() {
        var dimensions = ImageDimensions.of("image/png", ImageHeaders.png(-1, -1)).orElseThrow();

        assertThat(dimensions).isEqualTo(new ImageDimensions(0xFFFFFFFFL, 0xFFFFFFFFL));
        assertThat(dimensions.pixels()).isEqualTo(Long.MAX_VALUE);
        assertThat(dimensions.isOverPixelLimit()).isTrue();
    }

    private static byte[] encoded(String format, int width, int height) throws IOException {
        var output = new ByteArrayOutputStream();
        ImageIO.write(new BufferedImage(width, height, BufferedImage.TYPE_INT_RGB), format, output);
        return output.toByteArray();
    }

    private static void littleEndian(byte[] bytes, int offset, long value, int length) {
        for (int i = 0; i < length; i++) {
            bytes[offset + i] = (byte) (value >> (8 * i));
        }
    }
}
