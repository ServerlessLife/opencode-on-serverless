// The sign-in page of an installation that signs people in with their own GitHub token.
import { followOpenCodeScheme, LOGO, useStyle } from './style.ts';

useStyle();
followOpenCodeScheme();
document.getElementById('logo')!.innerHTML = LOGO; // constant
const form = document.querySelector('form')!;
const error = document.querySelector('[role=alert]')!;
async function signIn(event: SubmitEvent): Promise<void> {
  event.preventDefault();
  error.textContent = '';
  const body = JSON.stringify({
    token: form.querySelector('input')!.value,
  });
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(body),
  );
  // CloudFront signs the request to the portal Lambda, which needs the body's hash from the sender.
  const hash = [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('');
  const response = await fetch('/auth/token', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-amz-content-sha256': hash,
    },
    body,
  });
  if (response.ok) {
    location.href = '/sessions.html';
    return;
  }
  const answer = await response.text();
  error.textContent = answer.startsWith('{')
    ? (JSON.parse(answer) as { error: string }).error
    : answer;
}
form.addEventListener('submit', (event) => void signIn(event));
