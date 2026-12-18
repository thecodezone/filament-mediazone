<?php

declare(strict_types=1);

namespace Codezone\MediaZone\Tests\Feature;

use Codezone\MediaZone\Tests\TestCase;
use Illuminate\Support\Facades\Blade;

/**
 * Regression test for a finding from PR #78's automated review: a single
 * Media can be shared by several records with no single owner, so the
 * per-product location backfill migration deliberately leaves its crop on
 * the shared literal location (e.g. "silo_image") rather than a per-record
 * one (e.g. "silo_image_123"). The admin picker's thumbnail only matched
 * crops_by_location by the exact per-record location, so it never
 * recognized that crop as already-cropped for either record - the picker
 * showed the uncropped original even though a usable crop existed.
 */
class MediaPickerThumbnailLocationFallbackTest extends TestCase
{
    protected function setUp(): void
    {
        parent::setUp();

        // The real template's non-image branch references <x-filament::icon>,
        // which this package's test harness doesn't register (Filament is
        // the host app's dependency, not this package's). Blade resolves
        // component tags for every branch at compile time, even one not
        // taken at runtime, so rendering the real file needs a stand-in.
        Blade::anonymousComponentPath(__DIR__.'/../Support/filament-stub-components', 'filament');
    }

    private function renderThumbnail(array $item, ?string $locationKey, ?string $locationRegisteredKey): string
    {
        return view('mediazone::components.media-picker-thumbnail', [
            'item' => $item,
            'uuid' => 'test-uuid',
            'locationKey' => $locationKey,
            'locationRegisteredKey' => $locationRegisteredKey,
            'lazy' => false,
        ])->render();
    }

    public function test_falls_back_to_the_shared_literal_location_when_the_per_record_one_is_missing(): void
    {
        $item = [
            'type' => 'image',
            'crops_by_location' => [
                'silo_image' => ['url' => 'https://example.com/shared-crop.webp', 'location' => 'silo_image'],
            ],
        ];

        $html = $this->renderThumbnail($item, 'silo_image_123', 'silo_image');

        $this->assertStringContainsString('https://example.com/shared-crop.webp', $html);
    }

    /**
     * Regression test for an optional finding on PR #17's own review: the
     * picker JS indexes a just-saved crop under crops_by_location by both
     * its location and its key (picker.blade.php's onCropAdded), and a
     * locked crop's key is always the registered key. So on a page with two
     * picker fields sharing one Media, saving a locked crop for one field
     * can leave the *other* field's crops_by_location["silo_image"] slot
     * holding the first field's crop, not the genuine shared-literal one.
     * The fallback must only accept that slot when its own stored location
     * really is the literal - never another record's.
     */
    public function test_does_not_fall_back_when_the_literal_key_slot_holds_another_records_crop(): void
    {
        $item = [
            'type' => 'image',
            'url' => 'https://example.com/original.jpg',
            'crops_by_location' => [
                // Looks like the shared literal by its array key, but its
                // own "location" reveals it's actually record 456's crop -
                // written here only because the picker JS also indexes by
                // key, not location.
                'silo_image' => ['url' => 'https://example.com/other-records-crop.webp', 'location' => 'silo_image_456'],
            ],
        ];

        $html = $this->renderThumbnail($item, 'silo_image_123', 'silo_image');

        $this->assertStringContainsString('https://example.com/original.jpg', $html);
        $this->assertStringNotContainsString('other-records-crop.webp', $html);
    }

    public function test_prefers_the_exact_per_record_location_over_the_shared_literal(): void
    {
        $item = [
            'type' => 'image',
            'crops_by_location' => [
                'silo_image' => ['url' => 'https://example.com/shared-crop.webp'],
                'silo_image_123' => ['url' => 'https://example.com/own-crop.webp'],
            ],
        ];

        $html = $this->renderThumbnail($item, 'silo_image_123', 'silo_image');

        $this->assertStringContainsString('https://example.com/own-crop.webp', $html);
        $this->assertStringNotContainsString('shared-crop.webp', $html);
    }

    public function test_does_not_fall_back_to_an_unrelated_records_location(): void
    {
        $item = [
            'type' => 'image',
            'url' => 'https://example.com/original.jpg',
            'crops_by_location' => [
                // Belongs to a different record entirely - not the shared
                // literal, so it must never be treated as a match.
                'silo_image_456' => ['url' => 'https://example.com/other-records-crop.webp'],
            ],
        ];

        $html = $this->renderThumbnail($item, 'silo_image_123', 'silo_image');

        $this->assertStringContainsString('https://example.com/original.jpg', $html);
        $this->assertStringNotContainsString('other-records-crop.webp', $html);
    }
}
