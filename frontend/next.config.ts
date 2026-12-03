import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "export",
  transpilePackages: ["@ax/bridge"],
  images: { unoptimized: true },
  poweredByHeader: false,
  // 개발 서버만: 휴대폰 Expo Go 가 PC 의 Wi-Fi 주소로 웹을 불러올 때 개발용 스크립트(/_next/*)를 막지 않게 한다.
  // 배포(정적 내보내기)에는 영향이 없다
  allowedDevOrigins: ["172.16.30.197"],
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
