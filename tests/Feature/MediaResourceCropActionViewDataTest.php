<?php

declare(strict_types=1);

namespace Codezone\MediaZone\Tests\Feature;

use Codezone\MediaZone\Filament\Resources\MediaResource;
use Codezone\MediaZone\Forms\Components\MediaPicker;
use Codezone\MediaZone\Media\MediaLocation;
use Codezone\MediaZone\Models\Media;
use Codezone\MediaZone\Tests\TestCase;
use Illuminate\Foundation\Testing\RefreshDatabase;

/**
 * Regression coverage for the standalone Media Library's crop editor
 * (MediaResource). Unlike a MediaPicker field, this editor has no notion of
 * which record a crop belongs to, so a location computed per-record by a
 * field's location() closure (e.g. "silo_image_123") must never be treated
 * as freely editable here - doing so risks it being silently overwritten
 * with the plain registered literal on save, reintroducing the exact
 * cross-record crop collision per-record locations exist to prevent.
 */
class MediaResourceCropActionViewDataTest extends TestCase
{
    use RefreshDatabase;

    private function registerSiloLocation(): void
    {
        $location = new class extends MediaLocation
        {
            public function getKey(): string
            {
                return 'silo_image';
            }

            public function getLabel(): string
            {
                return 'Silo Image';
            }
        };

        config(['media.crop_locations' => [get_class($location)]]);
    }

    public function test_editing_a_crop_with_a_per_record_location_is_locked(): void
    {
        $this->registerSiloLocation();

        $media = Media::factory()->create();
        $crop = ['id' => 'c1', 'key' => 'silo_image', 'location' => 'silo_image_4181'];

        $data = MediaResource::cropActionViewData($media, $crop);

        $this->assertTrue($data['locationLocked']);
        $this->assertSame('silo_image_4181', $data['defaultLocation']);
    }

    public function test_editing_a_crop_with_an_exactly_registered_location_stays_free(): void
    {
        $this->registerSiloLocation();

        $media = Media::factory()->create();
        $crop = ['id' => 'c1', 'key' => 'silo_image', 'location' => 'silo_image'];

        $data = MediaResource::cropActionViewData($media, $crop);

        $this->assertFalse($data['locationLocked']);
        $this->assertNull($data['defaultLocation']);
    }

    public function test_editing_a_crop_with_no_location_stays_free(): void
    {
        $this->registerSiloLocation();

        $media = Media::factory()->create();
        $crop = ['id' => 'c1', 'key' => 'custom', 'location' => null];

        $data = MediaResource::cropActionViewData($media, $crop);

        $this->assertFalse($data['locationLocked']);
        $this->assertNull($data['defaultLocation']);
    }

    public function test_adding_a_brand_new_crop_has_no_location_lock_keys(): void
    {
        $this->registerSiloLocation();

        $media = Media::factory()->create();

        $data = MediaResource::cropActionViewData($media);

        $this->assertArrayNotHasKey('locationLocked', $data);
        $this->assertArrayNotHasKey('defaultLocation', $data);
    }

    private function callHydrateSelectedCropUrl(MediaPicker $picker, array $arr): array
    {
        $method = new \ReflectionMethod($picker, 'hydrateSelectedCropUrl');
        $method->setAccessible(true);

        return $method->invoke($picker, $arr);
    }

    /**
     * Regression test: a single Media can be shared by many records (e.g.
     * two products' silo images), each with its own locked location that
     * maps to the same registry key. Resolving which crop's URL to show for
     * one record must not pick up another record's crop just because they
     * share a key.
     */
    public function test_selected_crop_url_only_matches_this_fields_own_location(): void
    {
        $picker = MediaPicker::make('silo_images')->location('silo_image_1');

        $arr = [
            'crop_key' => 'silo_image',
            'crops' => [
                ['key' => 'silo_image', 'location' => 'silo_image_2', 'url' => 'https://example.com/other-record.webp'],
                ['key' => 'silo_image', 'location' => 'silo_image_1', 'url' => 'https://example.com/this-record.webp'],
            ],
        ];

        $result = $this->callHydrateSelectedCropUrl($picker, $arr);

        $this->assertSame('https://example.com/this-record.webp', $result['selected_crop_url'] ?? null);
    }

    public function test_selected_crop_url_resolves_nothing_when_only_another_records_crop_shares_the_key(): void
    {
        $picker = MediaPicker::make('silo_images')->location('silo_image_1');

        $arr = [
            'crop_key' => 'silo_image',
            'crops' => [
                ['key' => 'silo_image', 'location' => 'silo_image_2', 'url' => 'https://example.com/other-record.webp'],
            ],
        ];

        $result = $this->callHydrateSelectedCropUrl($picker, $arr);

        $this->assertArrayNotHasKey('selected_crop_url', $result);
    }

    public function test_selected_crop_url_still_matches_by_key_alone_when_the_field_is_unlocked(): void
    {
        $picker = MediaPicker::make('silo_images');

        $arr = [
            'crop_key' => 'silo_image',
            'crops' => [
                ['key' => 'silo_image', 'location' => null, 'url' => 'https://example.com/unlocked.webp'],
            ],
        ];

        $result = $this->callHydrateSelectedCropUrl($picker, $arr);

        $this->assertSame('https://example.com/unlocked.webp', $result['selected_crop_url'] ?? null);
    }
}
