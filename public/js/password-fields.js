export function bindPasswordFields(form) {
  const warning = document.createElement('small');
  warning.className = 'caps-warning';
  warning.setAttribute('role', 'status');
  for (const input of form.querySelectorAll('input[type="password"]')) {
    const label = input.labels[0];
    const name = label.querySelector('span').textContent;
    let button = input.nextElementSibling;
    if (!button) {
      const wrapper = document.createElement('div');
      wrapper.className = 'login__password';
      input.before(wrapper);
      button = document.createElement('button');
      button.type = 'button';
      button.className = 'login__eye';
      button.innerHTML = '<i data-lucide="eye" aria-hidden="true"></i><i data-lucide="eye-off" aria-hidden="true"></i>';
      wrapper.append(input, button);
    }
    const setVisible = (visible) => {
      input.type = visible ? 'text' : 'password';
      button.title = visible ? 'Parolayı gizle' : 'Parolayı göster';
      button.setAttribute('aria-label', name + (visible ? ' gizle' : ' göster'));
    };
    setVisible(false);
    button.addEventListener('click', () => setVisible(input.type === 'password'));
    form.addEventListener('reset', () => setVisible(false));
    const checkCaps = event => {
      if (event.getModifierState('CapsLock')) {
        input.parentElement.after(warning);
        warning.textContent = 'Caps Lock açık';
      } else warning.remove();
    };
    input.addEventListener('keydown', checkCaps);
    input.addEventListener('keyup', checkCaps);
    input.addEventListener('blur', () => warning.remove());
  }
}
