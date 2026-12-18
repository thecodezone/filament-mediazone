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
                'silo_image' => ['url' => 'https://example.com/shared-crop.webp'],
            ],
        ];

        $html = $this->renderThumbnail($item, 'silo_image_123', 'silo_image');

        $this->assertStringContainsString('https://example.com/shared-crop.webp', $html);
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
