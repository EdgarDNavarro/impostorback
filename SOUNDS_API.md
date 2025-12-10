# API de Sonidos - Backend

## Base URL
```
http://localhost:4021
```

## Endpoints REST

### 1. Subir un archivo de sonido
**POST** `/api/sounds/upload`

**Content-Type:** `multipart/form-data`

**Body:**
- `sound` (file): Archivo MP3 (máximo 1MB)
- `uploadedBy` (string, opcional): Nombre del usuario que sube el archivo

**Response exitoso (200):**
```json
{
  "success": true,
  "sound": {
    "id": "uuid-generado",
    "originalName": "nombre-original.mp3",
    "url": "/uploads/filename-unico.mp3",
    "size": 123456
  }
}
```

**Errores:**
- 400: No se proporcionó archivo
- 413: Archivo muy grande (>1MB)
- 400: Tipo de archivo no permitido (solo MP3)

---

### 2. Obtener lista de sonidos
**GET** `/api/sounds`

**Response (200):**
```json
{
  "sounds": [
    {
      "id": "uuid",
      "originalName": "sonido.mp3",
      "url": "/uploads/filename.mp3",
      "size": 123456,
      "uploadedAt": 1234567890,
      "uploadedBy": "NombreUsuario"
    }
  ]
}
```

---

### 3. Eliminar un sonido
**DELETE** `/api/sounds/:id`

**Response exitoso (200):**
```json
{
  "success": true,
  "message": "Sonido eliminado"
}
```

**Errores:**
- 404: Sonido no encontrado

---

### 4. Health Check
**GET** `/api/health`

**Response (200):**
```json
{
  "status": "ok",
  "sounds": 5
}
```

---

### 5. Acceder a archivos de audio
**GET** `/uploads/:filename`

Retorna el archivo de audio directamente. Los archivos están servidos estáticamente.

**Ejemplo:**
```
http://localhost:4021/uploads/abc123-1234567890.mp3
```

---

## Eventos Socket.IO

### Cliente → Servidor

#### `play_sound`
Reproducir un sonido para todos en la sala.

**Payload:**
```typescript
{
  roomId: string;
  soundId: string;
}
```

---

### Servidor → Cliente

#### `sound_play`
Notificación de que se debe reproducir un sonido.

**Payload:**
```typescript
{
  soundId: string;
  url: string;
  playedBy: string; // socket.id del usuario que lo reprodujo
}
```

---

## Restricciones

- **Tamaño máximo:** 1MB por archivo
- **Formato:** Solo archivos MP3 (audio/mpeg, audio/mp3)
- **Almacenamiento:** Los archivos se guardan en `/backimpostor/uploads/`
- **Base de datos:** La información de los archivos se persiste en `sounds-db.json`
- **Nombres:** Se generan automáticamente con UUID + timestamp para evitar colisiones

---

## Ejemplo de uso con JavaScript

### Subir un archivo
```javascript
const formData = new FormData();
formData.append('sound', audioFile); // File object
formData.append('uploadedBy', 'Usuario123');

const response = await fetch('http://localhost:4021/api/sounds/upload', {
  method: 'POST',
  body: formData
});

const data = await response.json();
console.log('Sonido subido:', data.sound.url);
```

### Reproducir un sonido en la sala
```javascript
socket.emit('play_sound', {
  roomId: 'abc123',
  soundId: 'uuid-del-sonido'
});
```

### Escuchar cuando se reproduce un sonido
```javascript
socket.on('sound_play', ({ soundId, url, playedBy }) => {
  const audio = new Audio(`http://localhost:4021${url}`);
  audio.play();
});
```

---

## Notas

- Los archivos persisten en el servidor y su información se guarda en `sounds-db.json`
- La base de datos JSON se carga al iniciar el servidor y se actualiza en cada operación
- No hay límite en el número total de archivos (excepto espacio en disco)
- Los archivos no se eliminan automáticamente cuando termina una partida
- En producción, considera implementar:
  - Autenticación para subir/eliminar archivos
  - Límite de archivos por usuario
  - Limpieza automática de archivos antiguos
  - CDN para servir los archivos
  - Migración a una base de datos real (MongoDB, PostgreSQL, etc.)

## Archivos del Sistema

- **uploads/**: Carpeta donde se almacenan los archivos MP3
- **sounds-db.json**: Base de datos JSON con la metadata de cada sonido
  - `id`: UUID único del sonido
  - `originalName`: Nombre original del archivo
  - `filename`: Nombre físico en el servidor
  - `size`: Tamaño en bytes
  - `uploadedAt`: Timestamp de cuando se subió
  - `uploadedBy`: Nombre del usuario que lo subió
