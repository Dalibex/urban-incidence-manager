package es.uma.urbanpulse.incidents.service;

import static org.assertj.core.api.Assertions.assertThat;

import es.uma.urbanpulse.incidents.TestImages;
import es.uma.urbanpulse.incidents.entity.EvidenceContent;
import java.awt.Color;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

/** Unit tests of #425 for the small version of a photo: T1, T3, T4 and T14. */
class PhotoThumbnailTest {

    // T1
    @Test
    void aLargeJpegGetsAJpegThumbnailOf256OnItsLongestSide() {
        var thumbnail = PhotoThumbnail.of(EvidenceContent.of(TestImages.jpeg(1920, 1440)));

        assertThat(thumbnail).isPresent();
        assertThat(thumbnail.get().width()).isEqualTo(256);
        assertThat(thumbnail.get().height()).isEqualTo(192);
        var image = TestImages.read(thumbnail.get().bytes());
        assertThat(image.getWidth()).isEqualTo(256);
        assertThat(image.getHeight()).isEqualTo(192);
        assertThat(EvidenceContent.of(thumbnail.get().bytes()).contentType())
                .isEqualTo(PhotoThumbnail.CONTENT_TYPE);
    }

    @Test
    void aSmallPhotoIsNeverMadeLarger() {
        var thumbnail = PhotoThumbnail.of(EvidenceContent.of(TestImages.jpeg(100, 40))).get();

        assertThat(thumbnail.width()).isEqualTo(100);
        assertThat(thumbnail.height()).isEqualTo(40);
    }

    // T3
    @Test
    void aTransparentPngGetsAWhiteBackgroundInTheJpeg() {
        var thumbnail =
                PhotoThumbnail.of(EvidenceContent.of(TestImages.transparentPng(600, 300))).get();

        var image = TestImages.read(thumbnail.bytes());
        assertThat(image.getWidth()).isEqualTo(256);
        assertThat(image.getHeight()).isEqualTo(128);
        assertThat(image.getColorModel().hasAlpha()).isFalse();
        assertThat(TestImages.isCloseTo(image.getRGB(10, 64), TestImages.LEFT)).isTrue();
        assertThat(TestImages.isCloseTo(image.getRGB(245, 64), Color.WHITE)).isTrue();
    }

    // T4: a photo whose pixels are already upright.
    @Test
    void aPortraitPhotoStaysPortrait() {
        var thumbnail = PhotoThumbnail.of(EvidenceContent.of(TestImages.jpeg(1440, 1920))).get();

        assertThat(thumbnail.width()).isEqualTo(192);
        assertThat(thumbnail.height()).isEqualTo(256);
    }

    // T4: a phone stores landscape pixels and the EXIF tag "turn 90° clockwise". The left half of
    // the stored pixels ends up on top.
    @ParameterizedTest
    @ValueSource(booleans = {true, false})
    void aPhotoTakenInPortraitKeepsTheOrientationOfItsExifTag(boolean bigEndian) {
        var stored = TestImages.withExifOrientation(TestImages.jpeg(400, 200), 6, bigEndian);

        var thumbnail = PhotoThumbnail.of(EvidenceContent.of(stored)).get();

        assertThat(thumbnail.width()).isEqualTo(128);
        assertThat(thumbnail.height()).isEqualTo(256);
        var image = TestImages.read(thumbnail.bytes());
        assertThat(TestImages.isCloseTo(image.getRGB(64, 10), TestImages.LEFT)).isTrue();
        assertThat(TestImages.isCloseTo(image.getRGB(64, 245), TestImages.RIGHT)).isTrue();
    }

    @Test
    void anUpsideDownPhotoIsTurnedRound() {
        var stored = TestImages.withExifOrientation(TestImages.jpeg(400, 200), 3, true);

        var image = TestImages.read(PhotoThumbnail.of(EvidenceContent.of(stored)).get().bytes());

        assertThat(image.getWidth()).isEqualTo(256);
        assertThat(TestImages.isCloseTo(image.getRGB(10, 64), TestImages.RIGHT)).isTrue();
        assertThat(TestImages.isCloseTo(image.getRGB(245, 64), TestImages.LEFT)).isTrue();
    }

    @Test
    void aDamagedExifSegmentIsIgnored() {
        var stored = TestImages.withExifOrientation(TestImages.jpeg(400, 200), 6, true);
        // Points the first IFD far beyond the end of the segment.
        int ifdOffset = 2 + 4 + 6 + 4;
        stored[ifdOffset] = 0x7F;

        var thumbnail = PhotoThumbnail.of(EvidenceContent.of(stored)).get();

        assertThat(thumbnail.width()).isEqualTo(256);
        assertThat(thumbnail.height()).isEqualTo(128);
    }

    // T14: the header is read, the pixels never are.
    @Test
    void anImageThatDeclaresTooManyPixelsHasNoThumbnail() {
        var huge = TestImages.pngDeclaring(50_000, 50_000);

        assertThat(PhotoThumbnail.of(EvidenceContent.of(huge))).isEmpty();
    }

    @Test
    void aWebpHasNoThumbnail() {
        assertThat(PhotoThumbnail.of(EvidenceContent.of(TestImages.webp()))).isEmpty();
    }

    @Test
    void aDamagedJpegHasNoThumbnail() {
        var damaged = new byte[] {(byte) 0xFF, (byte) 0xD8, (byte) 0xFF, 0x00, 0x01, 0x02};

        assertThat(PhotoThumbnail.of(EvidenceContent.of(damaged))).isEmpty();
    }
}
