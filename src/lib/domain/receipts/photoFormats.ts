import { browserCookie, readBrowserCookie } from '../browserCookie';
import { isPreviewable, type ReceiptFormat } from './file';

/** The formats a photo can be turned into. Both are encoded by the browser (`$lib/receipts/photo`). */
export const PHOTO_TARGETS = ['jpeg', 'webp'] as const satisfies readonly ReceiptFormat[];
export type PhotoTarget = (typeof PHOTO_TARGETS)[number];

/** In the address of an export. Anything but a target gives the photos as they are kept. */
export const PHOTOS_PARAM = 'photos';
export const parsePhotoTarget = (value: string | null): PhotoTarget | null =>
	PHOTO_TARGETS.find((target) => target === value) ?? null;

/**
 * What a receipt is once an export has turned its photos into `target`. A HEIC stays one, since most
 * browsers cannot read it, and a PDF is no photo.
 */
export const exportedFormat = (format: ReceiptFormat, target: PhotoTarget | null): ReceiptFormat =>
	target && isPreviewable(format) ? target : format;

/** The last choice made in the export dialog, kept by the browser like the format beside it. */
const EXPORTED_AS = 'bp-export-photos';
export const exportedPhotosCookie = (target: PhotoTarget | null, secure: boolean) =>
	browserCookie(EXPORTED_AS, target ?? 'original', secure);
export const lastExportedPhotos = (cookies: string) =>
	parsePhotoTarget(readBrowserCookie(cookies, EXPORTED_AS));

/** Settings > Preferences: photos are made lighter as they are attached, unless this says no. */
export const PHOTO_WEIGHT_COOKIE = 'bp-receipt-photos';
const AS_TAKEN = 'as-taken';
export const photoWeightCookie = (lighter: boolean, secure: boolean) =>
	browserCookie(PHOTO_WEIGHT_COOKIE, lighter ? 'lighter' : AS_TAKEN, secure);
export const makesPhotosLighter = (value: string | null | undefined) => value !== AS_TAKEN;
