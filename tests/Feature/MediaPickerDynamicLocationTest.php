<?php

declare(strict_types=1);

namespace Codezone\MediaZone\Tests\Feature;

use Codezone\MediaZone\Forms\Components\MediaPicker;
use Codezone\MediaZone\Livewire\MediaCropperPanel;
use Codezone\MediaZone\Models\Media;
use Codezone\MediaZone\Tests\TestCase;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Storage;
use Livewire\Livewire;

/**
 * MediaCropperPanelSiblingKeyCollisionTest already covers the "same real
 * location + key really is the same slot" invariant. That invariant breaks
 * down when a single field definition is reused across many unrelated
 * records - e.g. a resource form built once per model rather than once per
 * record - and the consuming app passes a literal ->location('some_label')
 * that is identical for every record. Every one of those records then
 * collides into one logical slot, and saving one record's crop silently
 * strips another's breakpoints (the exact shape of the Ancillary silo-image
 * incident this change fixes).
 *
 * ->location() accepting a Closure lets a consumer resolve a genuinely
 * unique key per record (mirroring ->initialView()'s existing string|Closure
 * support), without changing anything for a consumer that still passes a
 * literal string.
 */
class MediaPickerDynamicLocationTest extends TestCase
{
    use RefreshDatabase;

    private function makeSolidImage(int $r, int $g, int $b): string
    {
        $image = imagecreatetruecolor(100, 100);
        $color = imagecolorallocate($image, $r, $g, $b);
        imagefilledrectangle($image, 0, 0, 99, 99, $color);

        ob_start();
        imagepng($image);
        $contents = ob_get_clean();
        imagedestroy($image);

        return $contents;
    }

    private function makeMedia(string $path): Media
    {
        $dispatcher = Media::getEventDispatcher();
        Media::unsetEventDispatcher();
        try {
            return Media::factory()->create([
                'disk' => 'media',
                'directory' => 'silo_images',
                'visibility' => 'public',
                'name' => 'source',
                'path' => $path,
                'url' => 'https://example.com/media/'.$path,
                'width' => 100,
                'height' => 100,
                'size' => 0,
                'type' => 'image/png',
                'ext' => 'png',
                'crops' => [],
            ]);
        } finally {
            Media::setEventDispatcher($dispatcher);
        }
    }

    public function test_location_still_accepts_a_literal_string(): void
    {
        $field = MediaPicker::make('silo_images')->location('silo_image');

        $this->assertSame('silo_image', $field->getLocationKey());
    }

    public function test_location_accepts_and_evaluates_a_closure(): void
    {
        $field = MediaPicker::make('silo_images')->location(fn () => 'resolved_dynamically');

        $this->assertSame('resolved_dynamically', $field->getLocationKey());
    }

    public function test_location_closure_can_return_null(): void
    {
        $field = MediaPicker::make('silo_images')->location(fn () => null);

        $this->assertNull($field->getLocationKey());
    }

    /**
     * End-to-end version of the collision this change fixes: two unrelated
     * Media records, each saved through a MediaCropperPanel configured with
     * a *different* resolved location (as a per-record closure would
     * produce), must not strip each other's breakpoints - unlike the
     * existing "same literal location" test, which correctly expects them
     * to collide.
     */
    public function test_two_records_given_different_resolved_locations_do_not_collide(): void
    {
        $pathA = 'silo_images/product-a.png';
        $pathB = 'silo_images/product-b.png';
        Storage::disk('media')->put($pathA, $this->makeSolidImage(255, 0, 0));
        Storage::disk('media')->put($pathB, $this->makeSolidImage(0, 0, 255));

        $mediaA = $this->makeMedia($pathA);
        $mediaB = $this->makeMedia($pathB);

        // Simulates what ->location(fn ($record) => "silo_image_{$record->id}")
        // resolves to for two different product records.
        $locationForA = 'silo_image_'.$mediaA->id;
        $locationForB = 'silo_image_'.$mediaB->id;

        Livewire::test(MediaCropperPanel::class, ['media' => $mediaA->id])
            ->call('saveCrop', [
                'key' => 'silo_image', 'location' => $locationForA,
                'format' => 'png', 'quality' => 90,
                'x' => 0, 'y' => 0, 'width' => 50, 'height' => 50,
                'rotate' => 0, 'scaleX' => 1, 'scaleY' => 1,
                'targetWidth' => 0, 'targetHeight' => 0,
                'breakpoints' => ['mobile', 'tablet', 'desktop'],
            ]);

        $mediaA->refresh();
        $this->assertSame(['mobile', 'tablet', 'desktop'], array_values($mediaA->crops[0]['breakpoints']));

        Livewire::test(MediaCropperPanel::class, ['media' => $mediaB->id])
            ->call('saveCrop', [
                'key' => 'silo_image', 'location' => $locationForB,
                'format' => 'png', 'quality' => 90,
                'x' => 0, 'y' => 0, 'width' => 50, 'height' => 50,
                'rotate' => 0, 'scaleX' => 1, 'scaleY' => 1,
                'targetWidth' => 0, 'targetHeight' => 0,
                'breakpoints' => ['mobile', 'tablet', 'desktop'],
            ]);

        $mediaA->refresh();
        $mediaB->refresh();

        // Same key ("silo_image"), same directory ("silo_images"), but
        // genuinely distinct resolved locations - B's save must not have
        // touched A's breakpoints.
        $this->assertSame(['mobile', 'tablet', 'desktop'], array_values($mediaA->crops[0]['breakpoints']));
        $this->assertSame(['mobile', 'tablet', 'desktop'], array_values($mediaB->crops[0]['breakpoints']));
    }
}
