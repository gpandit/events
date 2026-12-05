import {api} from './api.js';

const form = document.getElementById('login-form');
const errorNode = document.getElementById('login-error');
const pinInput = document.getElementById('pin');

form.addEventListener('submit', async (event) => {
    event.preventDefault();
    errorNode.hidden = true;

    try {
        await api('/api/login', {method: 'POST', body: {pin: pinInput.value}});
        window.location.href = '/';
    } catch (error) {
        errorNode.textContent = error.message;
        errorNode.hidden = false;
        pinInput.select();
    }
});
