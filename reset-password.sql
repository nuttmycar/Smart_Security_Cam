UPDATE users SET password = '$2a$10$VbP9y2S/ehpd7Jb41B6r6empCECvruYT4l/kDV7W.EjFoUSQVsEzi' WHERE username = 'admin';
SELECT username, password FROM users WHERE username='admin';
