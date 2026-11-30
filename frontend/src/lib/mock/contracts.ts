import { ApiError } from "@/lib/api/errors";
import { defineMock } from "@/lib/api/mock";

// A15: 로그인 필요. 서버 분석(SCRUM-142)이 준비되기 전이라 실제 서버와 같이 503 으로 답한다.
// 화면은 파일이 분석되지 않았음을 알리고, 사용자가 고르면 예시 결과를 보여 준다.
defineMock("POST", "/api/v1/contracts", ({ authenticated }) => {
  if (!authenticated) throw new ApiError("unauthorized", 401, "unauthorized");
  throw new ApiError("server", 503, "service_unavailable");
});
