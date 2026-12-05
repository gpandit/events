export async function api(path, {method = 'GET', body} = {}) {
    let response;
    try {
        response = await fetch(path, {
            method,
            credentials: 'same-origin',
            headers: body ? {'Content-Type': 'application/json'} : {},
            body: body ? JSON.stringify(body) : undefined,
        });
    } catch {
        throw new Error('Cannot reach the till server');
    }

    if (response.status === 401 && path !== '/api/login') {
        window.location.href = '/login';
        throw new Error('Sign in required');
    }

    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
        throw new Error(data.message ?? 'Something went wrong');
    }

    return data;
}
