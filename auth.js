// 사이트 비밀번호 설정. hash 가 비어 있으면 비밀번호 없이 열린다.
// hash = SHA-256(salt + 비밀번호) 의 16진수 문자열. 비밀번호 원문은 여기에 적지 않는다.
window.SP_AUTH = { salt: "social-pass:", hash: "291079d6af08b517a738f6e8d2659d738efade6515efe3f1b4d0e12d324100f5" };
