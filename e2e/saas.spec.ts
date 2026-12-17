import { test, expect } from '@playwright/test';
test('two businesses register, configure, converse, confirm and retain isolated history',async({browser})=>{
 const contexts=[];
 for(const industry of ['barbershop','dentistry']){
  const context=await browser.newContext();contexts.push(context);const page=await context.newPage();
  await page.goto('/#/signup');
  await page.locator('#registerName').fill(industry==='dentistry'?'Clínica E2E':'Barbería E2E');
  await page.locator('#registerEmail').fill(crypto.randomUUID()+'@test.example');
  await page.locator('#registerPassword').fill('Password-E2E-1234');await page.locator('#registerIndustry').selectOption(industry);
  await page.locator('#register').click();await expect(page.getByRole('heading',{name:industry==='dentistry'?'Hola, Clínica E2E':'Hola, Barbería E2E'})).toBeVisible();
  const tenant=(await (await page.request.get('/api/me')).json()).tenantId;
  await expect(page.locator('.welcome')).toContainText(tenant);
  await page.getByRole('link',{name:'Asistente',exact:true}).click();
  await page.locator('#assistantName').fill('Asistente '+industry);await page.locator('#saveBusiness').click();
  await expect(page.getByRole('status').filter({hasText:'Asistente guardado.'})).toBeVisible();
  await page.getByRole('link',{name:'Agenda y horarios',exact:true}).click();
  await expect(page.locator('#hoursEditor input[type=checkbox]')).toHaveCount(7);
  await page.locator('#saveHours').click();await expect(page.getByRole('status').filter({hasText:'Horarios guardados.'})).toBeVisible();
  await page.getByRole('link',{name:'Servicios y productos',exact:true}).click();
  await page.getByText('Referencia del elemento (opcional)',{exact:true}).click();
  await page.locator('#itemId').fill('consulta');await page.locator('#itemName').fill('Consulta E2E');await page.locator('#price').fill('50');await page.locator('#saveItem').click();
  await expect(page.locator('#offerings')).toContainText('Consulta E2E');
  await page.getByRole('link',{name:'Simulador',exact:true}).click();
  await page.locator('#message').fill('reservar consulta 2040-01-03T09:00:00-05:00 nombre: Ana');await page.locator('#chat').click();await expect(page.locator('#chatResult')).toContainText('CONFIRMAR');
  await page.locator('#message').fill('CONFIRMAR');await page.locator('#chat').click();await expect(page.locator('#chatResult')).toContainText('Confirmado');
  const rows=await (await page.request.get('/api/appointments')).json();expect(rows).toHaveLength(1);
  await page.getByRole('link',{name:'Agenda y horarios',exact:true}).click();
  await expect(page.getByText('Ana',{exact:true})).toBeVisible();
  await page.locator('#serviceId').selectOption('consulta');await page.locator('#date').fill('2040-01-04');await page.getByRole('button',{name:'Consultar disponibilidad'}).click();
  await expect(page.locator('#slot option')).not.toHaveCount(1);await page.locator('#customer').fill('Reserva manual E2E');await page.getByRole('button',{name:'Confirmar reserva',exact:true}).click();await expect(page.getByText('Reserva manual E2E',{exact:true})).toBeVisible();
  await page.getByRole('link',{name:'Bandeja',exact:true}).click();
  await expect(page.locator('.conversation-row')).toHaveCount(1);await page.locator('.conversation-row').click();await expect(page.locator('#conversationHistory')).toContainText('Confirmado');
  await page.getByRole('button',{name:'Tomar conversación'}).click();await expect(page.locator('#humanMessage')).toBeVisible();
  await page.locator('#humanMessage').fill('Hola, soy parte del equipo.');await page.locator('.composer button').click();await expect(page.locator('#conversationHistory')).toContainText('Hola, soy parte del equipo.');
  await page.reload();await expect(page.locator('.conversation-row')).toHaveCount(1);
  await page.getByRole('link',{name:'Resumen',exact:true}).click();await expect(page.getByRole('heading',{name:industry==='dentistry'?'Hola, Clínica E2E':'Hola, Barbería E2E'})).toBeVisible();
  await expect(page.locator('.stat-card').filter({hasText:'Reservas activas'})).toContainText('2');
 }
 const a=await contexts[0].request.get('/api/conversations');const rows=await a.json();
 expect((await contexts[1].request.get('/api/conversations/'+rows[0].id)).status()).toBe(404);
 for(const context of contexts)await context.close();
});

test('local admin demo, navigation, connection states and logout',async({page})=>{
 await page.goto('/');await expect(page.getByRole('heading',{name:/Tu asistente atiende/})).toBeVisible();
 await page.getByRole('link',{name:'Entrar a la demo'}).click();
 await expect(page.locator('#email')).toHaveValue('admin');await expect(page.locator('#password')).toHaveValue('admin');
 await page.locator('#login').click();await expect(page.getByRole('heading',{name:'Hola, Barbería demo'})).toBeVisible();
 await expect(page.getByText('IA simulada disponible',{exact:true})).toBeVisible();
 await page.getByRole('link',{name:'Integraciones',exact:true}).click();await expect(page.getByRole('button',{name:'Conectar mi WhatsApp'})).toBeDisabled();
 await page.getByRole('link',{name:'Cuenta y equipo',exact:true}).click();await expect(page.getByText('admin@demo.local',{exact:true})).toBeVisible();
 await page.getByRole('link',{name:'Consumo y plan',exact:true}).click();await expect(page.getByRole('heading',{name:'Actividad reciente de IA'})).toBeVisible();
 await page.setViewportSize({width:390,height:844});await page.getByRole('button',{name:'Abrir menú'}).click();await page.getByRole('link',{name:'Resumen',exact:true}).click();
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBe(true);
 await page.setViewportSize({width:1280,height:850});await page.getByRole('button',{name:'Cerrar sesión'}).click();await expect(page.locator('#login')).toBeVisible();
 await page.goto('/#/dashboard');await expect(page.getByRole('navigation',{name:'Navegación principal'})).toHaveCount(0);
});

test('new customer signs out and logs in with email without typing a tenant',async({page})=>{
 const email=crypto.randomUUID()+'@test.example';
 await page.goto('/#/signup');await page.locator('#registerName').fill('Negocio nuevo');await page.locator('#registerEmail').fill(email);await page.locator('#registerPassword').fill('Password-E2E-1234');await page.locator('#register').click();
 await expect(page.getByRole('heading',{name:'Hola, Negocio nuevo'})).toBeVisible();
 const before=await (await page.request.get('/api/overview')).json();expect(before.counts.conversations).toBe(0);expect(before.counts.offerings).toBe(0);expect(before.setup.whatsapp.connected).toBe(false);
 await page.getByRole('button',{name:'Cerrar sesión'}).click();await page.locator('#email').fill(email);await page.locator('#password').fill('Password-E2E-1234');await page.locator('#login').click();
 await expect(page.getByRole('heading',{name:'Hola, Negocio nuevo'})).toBeVisible();expect((await (await page.request.get('/api/overview')).json()).business.id).toBe(before.business.id);
});

test('business profile, capabilities, consent withdrawal and local access recovery',async({page})=>{
 const email=crypto.randomUUID()+'@test.example';
 await page.goto('/#/signup');await page.locator('#registerName').fill('Negocio integral');await page.locator('#registerEmail').fill(email);await page.locator('#registerPassword').fill('Password-E2E-1234');await page.locator('#register').click();
 await expect(page.getByRole('heading',{name:'Hola, Negocio integral'})).toBeVisible();
 await page.getByRole('link',{name:'Datos de empresa',exact:true}).click();await page.locator('#business-address').fill('Calle de prueba 123');await page.locator('#business-phone').fill('+51 999 555 333');await page.getByRole('button',{name:'Guardar datos de empresa'}).click();await expect(page.getByRole('status').filter({hasText:'Datos del negocio guardados.'})).toBeVisible();
 await page.reload();await expect(page.locator('#business-address')).toHaveValue('Calle de prueba 123');
 await page.getByRole('link',{name:'Capacidades',exact:true}).click();await page.getByRole('checkbox',{name:'Reservas y disponibilidad',exact:true}).uncheck();await page.getByRole('button',{name:'Guardar capacidades'}).click();await expect(page.getByRole('status').filter({hasText:'Capacidades actualizadas.'})).toBeVisible();expect((await page.request.get('/api/availability?offeringId=corte&date=2040-01-03')).status()).toBe(403);
 await page.getByRole('link',{name:'Simulador',exact:true}).click();await page.locator('#message').fill('CONSENTIMIENTO');await page.locator('#chat').click();await expect(page.locator('#chatResult')).toContainText('Aviso demo-v1');await page.locator('#message').fill('ACEPTO MARKETING');await page.locator('#chat').click();await expect(page.locator('#chatResult')).toContainText('Autorización registrada');
 await page.getByRole('link',{name:'Consentimientos',exact:true}).click();await expect(page.locator('.stat-card').filter({hasText:'Marketing'})).toContainText('Autorizado');
 await page.getByRole('link',{name:'Simulador',exact:true}).click();await page.locator('#message').fill('BAJA');await page.locator('#chat').click();await expect(page.locator('#chatResult')).toContainText('BAJA');await page.getByRole('link',{name:'Consentimientos',exact:true}).click();await expect(page.locator('.stat-card').filter({hasText:'Marketing'})).toContainText('Retirado');
 await page.getByRole('button',{name:'Cerrar sesión'}).click();await page.getByRole('link',{name:'Olvidé mi contraseña'}).click();await page.locator('#recoverEmail').fill(email);await page.getByRole('button',{name:'Solicitar recuperación'}).click();await expect(page.getByRole('status').filter({hasText:'Solicitud procesada.'})).toBeVisible();
 await page.getByRole('link',{name:'Abrir buzón de prueba'}).click();await page.locator('.mail-item').filter({hasText:email}).getByRole('link',{name:'Abrir recuperación'}).click();await page.locator('#accessPassword').fill('Password-renewed-123');await page.getByRole('button',{name:'Guardar contraseña'}).click();await expect(page.locator('#login')).toBeVisible();
 await page.locator('#email').fill(email);await page.locator('#password').fill('Password-renewed-123');await page.locator('#login').click();await expect(page.getByRole('heading',{name:'Hola, Negocio integral'})).toBeVisible();
});
