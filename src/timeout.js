export const HOST_TIMEOUT_MS=30000;

export class HostTimeoutError extends Error {
  constructor(label,ms) {
    super(`${label}: ${ms/1000}초 응답 시간 초과. 완료된 변경이 남을 수 있습니다. 서버 상태와 단계 로그를 확인하세요.`);
    this.name='HostTimeoutError';
  }
}

// Invoke inside the promise so synchronous SDK errors use the same cleanup path.
export async function withTimeout(label,invoke,ms=HOST_TIMEOUT_MS) {
  let timer;
  try {
    return await Promise.race([
      Promise.resolve().then(invoke),
      new Promise((_,reject)=>{timer=setTimeout(()=>reject(new HostTimeoutError(label,ms)),ms);}),
    ]);
  } finally {clearTimeout(timer);}
}
