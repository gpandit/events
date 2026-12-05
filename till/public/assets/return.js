const MESSAGES = {
    success: ['Payment received', 'Thank you! You can close this page.'],
    cancelled: ['Payment cancelled', 'No money was taken. Ask the cashier for a new payment code.'],
    failed: ['Payment failed', 'The payment did not go through. Ask the cashier for a new payment code.'],
};

const result = new URLSearchParams(window.location.search).get('result');
const [title, message] = MESSAGES[result] ?? ['Payment', 'You can close this page.'];

document.getElementById('return-title').textContent = title;
document.getElementById('return-message').textContent = message;
