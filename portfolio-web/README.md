# 포트폴리오 웹

여러 증권 계좌(종합·ISA·연금저축·IRP·DC)를 한 화면에서 보고, ChatGPT로 종목과 ETF 구성종목을 분석하는 개인용 웹페이지입니다. Claude 아티팩트로 만들었던 「포트폴리오 대시보드」를 독립 웹사이트로 옮긴 것입니다.

## 화면 구성

- **첫 화면**: 총 평가자산, 전일 대비·평가손익, 테마별 비중을 한 줄로 보여 주는 자산 리본(AI·반도체 연동 몫 표시)
- **계좌별 보유**: 계좌를 고르면 종목 목록이 나오고, 종목을 누르면 ChatGPT가 그 종목을 분석합니다
- **실질 보유 종목**: 보유 ETF마다 상위 구성종목을 ChatGPT에 물어 평가액에 곱해 합산합니다. 엔비디아·SK하이닉스·삼성전자처럼 여러 ETF에 겹쳐 있는 회사가 실제로 몇 %인지 보입니다. 결과는 브라우저에 저장됩니다
- **추이와 테마 노출**, **리밸런싱 작업대**(원본과 같은 계산: 1주 단위, 허용 오차, 퇴직연금 위험자산 70% 한도), **시장 이슈와 제안**, **종목 추세와 위험**
- **ChatGPT에게 묻기**: 오른쪽 서랍에서 포트폴리오 전체를 맥락으로 넘긴 채 대화합니다. 「웹 검색 사용」을 켜면 최신 자료를 찾아보고 출처를 붙입니다

## 실행

Node.js 18 이상만 있으면 됩니다(추가 패키지 없음).

```bash
cd portfolio-web
cp .env.example .env      # OPENAI_API_KEY 입력
node server.js            # http://localhost:8080
```

Docker:

```bash
docker build -t portfolio-web .
docker run -d -p 8080:8080 --env-file .env --name portfolio-web portfolio-web
```

외부에 공개한다면 `APP_PASSWORD`를 반드시 설정하고, HTTPS(리버스 프록시) 뒤에 두세요. 계좌 정보가 담긴 페이지입니다.

## 데이터 갱신

화면은 `data/portfolio.json`을 읽습니다. 잔고가 바뀌면 이 파일을 같은 형식으로 바꾸거나(`PORTFOLIO_DATA`로 다른 경로 지정 가능), 화면 상단의 **데이터 불러오기**로 JSON 파일을 올리면 그 브라우저에서만 바뀝니다. 한국투자증권 Open API로 이 파일을 자동 생성하는 작업은 n8n 워크플로나 별도 스크립트로 붙일 수 있습니다.

## ChatGPT 연결 방식

브라우저 → 이 서버의 `/api/ai` → OpenAI Responses API 순서로 호출합니다. API 키는 서버에만 있고 페이지에는 노출되지 않습니다. 분석 요청마다 보유 종목·비중·추세 요약이 OpenAI로 전송된다는 점에 유의하세요.

| 환경 변수 | 설명 |
|---|---|
| `OPENAI_API_KEY` | 필수. 없으면 대시보드만 동작 |
| `OPENAI_MODEL` | 기본 `gpt-5-mini` |
| `OPENAI_BASE_URL` | 기본 `https://api.openai.com/v1` |
| `APP_PASSWORD` | 설정 시 기본 인증으로 잠금 |
| `PORT` | 기본 8080 |
| `PORTFOLIO_DATA` | 포트폴리오 JSON 경로 |

이 화면과 AI 분석은 개인 참고용이며 투자 권유가 아닙니다.
