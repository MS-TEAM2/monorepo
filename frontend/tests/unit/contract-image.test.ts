import { describe, expect, it, vi } from "vitest";

import {
  jpegName,
  PHOTO_MAX_EDGE,
  PHOTO_QUALITY,
  photoResize,
  prepareContractPhoto,
  prepareContractPhotos,
  type DecodedPhoto,
  type PhotoDecoder,
} from "@/lib/contract-image";

const photo = (name: string, type = "image/jpeg", bytes = 4_000_000) =>
  new File([new Uint8Array(bytes)], name, { type, lastModified: 1_700_000_000_000 });

/** 크기만 정한 가짜 decoder. 다시 그리면 1,000바이트 JPEG 를 돌려준다 */
function fakeDecoder(width: number, height: number, encoded: Blob | null = new Blob([new Uint8Array(1000)])) {
  const close = vi.fn();
  const encode = vi.fn<DecodedPhoto["encode"]>(async () => encoded);
  const decode = vi.fn<PhotoDecoder>(async () => ({ width, height, encode, close }));
  return { decode, encode, close };
}

describe("사진 줄일 크기", () => {
  it("긴 변을 2000px 로 맞추고 비율을 유지한다", () => {
    expect(photoResize({ width: 4032, height: 3024 })).toEqual({ width: 2000, height: 1500 });
    expect(photoResize({ width: 3024, height: 4032 })).toEqual({ width: 1500, height: 2000 });
  });

  it("이미 2000px 이하면 줄이지 않는다", () => {
    expect(photoResize({ width: PHOTO_MAX_EDGE, height: 1200 })).toBeNull();
    expect(photoResize({ width: 800, height: 600 })).toBeNull();
  });

  it("아주 긴 사진도 0px 이 되지 않는다", () => {
    expect(photoResize({ width: 100_000, height: 10 })).toEqual({ width: 2000, height: 1 });
  });
});

describe("다시 그린 파일 이름", () => {
  it("확장자를 .jpg 로 바꾼다", () => {
    expect(jpegName("IMG_0001.HEIC")).toBe("IMG_0001.jpg");
    expect(jpegName("계약서.png")).toBe("계약서.jpg");
    expect(jpegName("계약서.1쪽.jpeg")).toBe("계약서.1쪽.jpg");
  });

  it("확장자가 없으면 붙인다", () => {
    expect(jpegName("계약서")).toBe("계약서.jpg");
    expect(jpegName(".jpg")).toBe("사진.jpg");
  });
});

describe("사진 다시 그리기 (SCRUM-306)", () => {
  it("큰 JPEG 는 2000px·품질 0.7 JPEG 로 다시 그린다", async () => {
    const { decode, encode, close } = fakeDecoder(4032, 3024);
    const result = await prepareContractPhoto(photo("IMG_0001.jpeg"), decode);

    expect(encode).toHaveBeenCalledWith({ width: 2000, height: 1500 }, PHOTO_QUALITY);
    expect(result.name).toBe("IMG_0001.jpg");
    expect(result.type).toBe("image/jpeg");
    expect(result.size).toBe(1000);
    expect(result.lastModified).toBe(1_700_000_000_000);
    expect(close).toHaveBeenCalledOnce();
  });

  it("큰 PNG 도 JPEG 로 바꾼다", async () => {
    const { decode } = fakeDecoder(3000, 4000);
    const result = await prepareContractPhoto(photo("스크린샷.png", "image/png"), decode);
    expect(result.name).toBe("스크린샷.jpg");
    expect(result.type).toBe("image/jpeg");
  });

  it("작은 사진은 원본 그대로 둔다", async () => {
    const { decode, encode, close } = fakeDecoder(1600, 1200);
    const original = photo("작은사진.jpg");
    expect(await prepareContractPhoto(original, decode)).toBe(original);
    expect(encode).not.toHaveBeenCalled();
    expect(close).toHaveBeenCalledOnce();
  });

  it("PDF 와 지원하지 않는 형식은 읽지도 않고 그대로 둔다 (형식 안내는 기존 검사가 맡는다)", async () => {
    const { decode } = fakeDecoder(4032, 3024);
    const pdf = photo("계약서.pdf", "application/pdf");
    const webp = photo("사진.webp", "image/webp");
    const heic = photo("IMG_0002.HEIC", "image/heic");

    expect(await prepareContractPhoto(pdf, decode)).toBe(pdf);
    expect(await prepareContractPhoto(webp, decode)).toBe(webp);
    expect(await prepareContractPhoto(heic, decode)).toBe(heic);
    expect(decode).not.toHaveBeenCalled();
  });

  it("읽지 못하면 원본 그대로 둔다", async () => {
    const original = photo("깨진사진.jpg");
    const decode = vi.fn<PhotoDecoder>(async () => {
      throw new Error("decode failed");
    });
    expect(await prepareContractPhoto(original, decode)).toBe(original);
  });

  it("그리지 못하거나 빈 결과면 원본 그대로 두고 사진을 닫는다", async () => {
    const original = photo("큰사진.jpg");
    const failed = fakeDecoder(4032, 3024, null);
    expect(await prepareContractPhoto(original, failed.decode)).toBe(original);
    expect(failed.close).toHaveBeenCalledOnce();

    const empty = fakeDecoder(4032, 3024, new Blob([]));
    expect(await prepareContractPhoto(original, empty.decode)).toBe(original);

    const thrown = fakeDecoder(4032, 3024);
    thrown.encode.mockRejectedValueOnce(new Error("canvas"));
    expect(await prepareContractPhoto(original, thrown.decode)).toBe(original);
    expect(thrown.close).toHaveBeenCalledOnce();
  });

  it("여러 장은 고른 순서대로 하나씩 처리한다", async () => {
    let open = 0;
    let maxOpen = 0;
    const decode: PhotoDecoder = async (file) => {
      open += 1;
      maxOpen = Math.max(maxOpen, open);
      const large = (file as File).name.startsWith("큰");
      return {
        width: large ? 4032 : 800,
        height: large ? 3024 : 600,
        encode: async () => new Blob([new Uint8Array(10)]),
        close: () => {
          open -= 1;
        },
      };
    };
    const files = [
      photo("큰1.HEIC.jpeg"),
      photo("작은.jpg"),
      photo("계약서.pdf", "application/pdf"),
      photo("큰2.png", "image/png"),
    ];

    const result = await prepareContractPhotos(files, decode);

    expect(result.map((file) => file.name)).toEqual(["큰1.HEIC.jpg", "작은.jpg", "계약서.pdf", "큰2.jpg"]);
    expect(result[1]).toBe(files[1]);
    expect(result[2]).toBe(files[2]);
    expect(maxOpen).toBe(1);
  });
});
