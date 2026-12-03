/**
 * S06 계약서 올리기에서 고른 사진을 글자 인식에 맞게 다시 그린다 (SCRUM-306).
 *
 * iPhone 사진 보관함의 HEIC 사진은 iOS가 원본 크기 JPEG로 바꿔 넘기는데, 이 파일이 글자 인식에서
 * `unreadable`로 실패했다. 앱 스캐너(`mobile/src/lib/scan-geometry.ts`의 `scanResize`)와 같은 기준으로
 * 긴 변 2000px, 품질 0.7, 방향 보정을 적용해 JPEG로 다시 만든다.
 * 형식·용량 검사는 `contract-upload.ts`가 그대로 맡는다. 여기서는 큰 JPEG·PNG만 바꾸고 나머지는 그대로 둔다.
 */

/** 긴 변 최대 크기. 앱 스캐너의 SCAN_MAX_EDGE 와 같다 */
export const PHOTO_MAX_EDGE = 2000;
/** JPEG 품질(0–1). 앱 스캐너의 SCAN_QUALITY(70) 와 같다 */
export const PHOTO_QUALITY = 0.7;
/** 다시 그릴 형식. PDF 와 지원하지 않는 형식은 손대지 않는다 */
const RESIZABLE_TYPES: readonly string[] = ["image/jpeg", "image/png"];

type Size = { width: number; height: number };

/** 읽어 들인 사진. 크기는 방향 보정을 적용한 뒤의 값이다 */
export type DecodedPhoto = Size & {
  /** 주어진 크기로 그려 JPEG 로 만든다. 실패하면 null */
  encode(size: Size, quality: number): Promise<Blob | null>;
  close(): void;
};

export type PhotoDecoder = (file: Blob) => Promise<DecodedPhoto>;

/** 줄일 크기. 이미 작으면 null(줄이지 않음). 비율을 유지한다 */
export function photoResize(size: Size, maxEdge = PHOTO_MAX_EDGE): Size | null {
  const longest = Math.max(size.width, size.height);
  if (longest <= maxEdge) return null;
  const ratio = maxEdge / longest;
  return {
    width: Math.max(1, Math.round(size.width * ratio)),
    height: Math.max(1, Math.round(size.height * ratio)),
  };
}

/** `계약서.HEIC` → `계약서.jpg`. 확장자가 없으면 붙인다 */
export function jpegName(name: string): string {
  const base = name.replace(/\.[^./]*$/, "");
  return `${base || "사진"}.jpg`;
}

/**
 * 큰 JPEG·PNG 를 줄여 JPEG 로 다시 만든다. 작은 사진, PDF, 지원하지 않는 형식은 그대로 돌려준다.
 * 읽거나 그리는 데 실패해도 원본을 그대로 돌려준다. 지금보다 나빠지지 않게 하고, 형식·용량 안내는
 * 기존 검사가 맡는다.
 */
export async function prepareContractPhoto(file: File, decode: PhotoDecoder = decodeInBrowser): Promise<File> {
  if (!RESIZABLE_TYPES.includes(file.type)) return file;
  let photo: DecodedPhoto | null = null;
  try {
    photo = await decode(file);
    const size = photoResize(photo);
    if (!size) return file;
    const blob = await photo.encode(size, PHOTO_QUALITY);
    if (!blob || blob.size === 0) return file;
    return new File([blob], jpegName(file.name), { type: "image/jpeg", lastModified: file.lastModified });
  } catch {
    return file;
  } finally {
    photo?.close();
  }
}

/** 고른 순서대로 하나씩 처리한다. 큰 사진 여러 장을 동시에 펼치면 휴대폰 메모리가 모자랄 수 있다 */
export async function prepareContractPhotos(
  files: readonly File[],
  decode: PhotoDecoder = decodeInBrowser,
): Promise<File[]> {
  const prepared: File[] = [];
  for (const file of files) prepared.push(await prepareContractPhoto(file, decode));
  return prepared;
}

/** 이미지 사진의 EXIF 방향을 적용해 읽는다. 옵션을 모르는 브라우저는 옵션 없이 다시 읽는다 */
async function readBitmap(file: Blob): Promise<ImageBitmap> {
  try {
    return await createImageBitmap(file, { imageOrientation: "from-image" });
  } catch (error) {
    if (error instanceof TypeError) return createImageBitmap(file);
    throw error;
  }
}

/**
 * 브라우저 구현. 줄인 크기의 canvas 에만 그린다. 원본 크기 canvas 는 iOS canvas 크기 제한에 걸릴 수 있다.
 * 테스트(node)에는 canvas 가 없어 `prepareContractPhoto` 는 decoder 를 인자로 받는다.
 */
const decodeInBrowser: PhotoDecoder = async (file) => {
  const bitmap = await readBitmap(file);
  return {
    width: bitmap.width,
    height: bitmap.height,
    encode: (size, quality) => {
      const canvas = document.createElement("canvas");
      canvas.width = size.width;
      canvas.height = size.height;
      const context = canvas.getContext("2d");
      if (!context) return Promise.resolve(null);
      // PNG 의 투명한 부분이 JPEG 에서 검게 되지 않게 흰 바탕을 깐다
      context.fillStyle = "#fff";
      context.fillRect(0, 0, size.width, size.height);
      context.drawImage(bitmap, 0, 0, size.width, size.height);
      return new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", quality));
    },
    close: () => bitmap.close(),
  };
};
