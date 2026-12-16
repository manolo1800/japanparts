import {
  Injectable,
  Logger,
  BadRequestException,
  NotFoundException,
  OnModuleInit,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, ILike } from 'typeorm';
import { Conversacion } from '../entities/conversacion.entity';
import { Mensaje } from '../entities/mensaje.entity';
import { Sku } from '../entities/sku.entity';
import { Cliente } from '../entities/cliente.entity';
import { Compatibilidad } from '../entities/compatibilidad.entity';
import { SkuImagen } from '../entities/sku-imagen.entity';
import { StorageService } from '../storage/storage.service';
import { OrdenService } from '../orden/orden.service';
import { DeepSeekService } from '../integrations/deepseek/deepseek.service';
import { MailService } from '../integrations/mail/mail.service';
import { BaileysService, IncomingMessagePayload } from '../integrations/whatsapp/baileys.service';
import { DemandaService } from '../demanda/demanda.service';
import { ConfiguracionSistemaService } from '../demanda/configuracion-sistema.service';
import {
  Channel,
  ConversationStatus,
  MessageRole,
  DeliveryType,
  PaymentStatus,
  CreateOrdenDto,
} from '@japonparts/shared';
import { ChatCompletionTool } from 'openai/resources/chat/completions';

@Injectable()
export class ConversacionService implements OnModuleInit {
  private readonly logger = new Logger(ConversacionService.name);

  // Definición de herramientas para DeepSeek Function Calling
  private readonly botTools: ChatCompletionTool[] = [
    {
      type: 'function',
      function: {
        name: 'buscar_repuesto',
        description:
          'Busca repuestos automotrices en el inventario por texto (nombre, descripción, código o marca), marca de vehículo, modelo o año. Incluye precio, stock y ubicación/sede del inventario.',
        parameters: {
          type: 'object',
          properties: {
            query: {
              type: 'string',
              description: 'Palabra clave o nombre de la autoparte (ej: pastillas de freno, filtro, amortiguador)',
            },
            marca_vehiculo: {
              type: 'string',
              description: 'Marca del automóvil (ej: Toyota, Nissan, Mitsubishi, Honda)',
            },
            modelo: {
              type: 'string',
              description: 'Modelo del automóvil (ej: Corolla, Yaris, Hilux, Sentra, Civic)',
            },
            anio: {
              type: 'number',
              description: 'Año de fabricación del vehículo (ej: 2012)',
            },
            ubicacion: {
              type: 'string',
              description: 'Ciudad, zona o sede opcional para priorizar resultados cercanos',
            },
          },
          required: ['query'],
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'consultar_disponibilidad',
        description:
          'Consulta el stock exacto en inventario, ubicación/sede del stock, descripción y precio de venta de un repuesto según su SKU o código.',
        parameters: {
          type: 'object',
          properties: {
            sku_id: {
              type: 'string',
              description: 'Identificador único UUID del SKU si se conoce',
            },
            sku_interno: {
              type: 'string',
              description: 'Código interno de la pieza (ej: TOY-PAS-001)',
            },
          },
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'consultar_ubicaciones_stock',
        description:
          'Consulta las ubicaciones o sedes donde se encuentra el stock disponible (para un repuesto específico o listando todas las sedes con inventario) con el fin de indicar al cliente cuál es la sede más cercana.',
        parameters: {
          type: 'object',
          properties: {
            sku_id: {
              type: 'string',
              description: 'Identificador único UUID del SKU si se conoce',
            },
            sku_interno: {
              type: 'string',
              description: 'Código interno de la pieza (ej: TOY-PAS-001)',
            },
            query: {
              type: 'string',
              description:
                'Nombre, marca o palabra clave del repuesto para consultar en qué sedes/ubicaciones hay stock. Si se omite junto con sku_id y sku_interno, devuelve todas las ubicaciones/sedes con inventario.',
            },
            solo_disponibles: {
              type: 'boolean',
              description: 'Si es true (por defecto), prioriza ubicaciones con stock mayor a 0.',
            },
          },
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'enviar_imagen_repuesto',
        description:
          'Envía al cliente por WhatsApp las fotos reales de un repuesto (máximo 3). Úsala cuando el cliente pida ver fotos o imágenes de un repuesto disponible que tenga imágenes.',
        parameters: {
          type: 'object',
          properties: {
            sku_id: { type: 'string', description: 'UUID del SKU' },
            sku_interno: { type: 'string', description: 'Código interno del SKU' },
            cantidad: {
              type: 'number',
              description: 'Cantidad de fotos a enviar (1 a 3). Por defecto 1.',
            },
          },
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'crear_orden_pendiente',
        description:
          'Crea un pedido o orden de venta en estado PENDIENTE cuando el cliente confirma su compra y proporciona sus datos.',
        parameters: {
          type: 'object',
          properties: {
            nombre_cliente: {
              type: 'string',
              description: 'Nombre completo del cliente',
            },
            telefono_cliente: {
              type: 'string',
              description: 'Número de teléfono o WhatsApp del cliente',
            },
            direccion_entrega: {
              type: 'string',
              description: 'Dirección o ciudad de entrega',
            },
            tipo_entrega: {
              type: 'string',
              enum: ['retiro', 'delivery', 'encomienda'],
              description: 'Método de recepción de la mercancía',
            },
            items: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  sku_id: { type: 'string' },
                  cantidad: { type: 'number' },
                  precio_unitario: { type: 'number' },
                },
                required: ['sku_id', 'cantidad'],
              },
              description: 'Lista de repuestos que el cliente desea comprar',
            },
          },
          required: ['nombre_cliente', 'telefono_cliente', 'items', 'tipo_entrega'],
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'registrar_producto_no_encontrado',
        description:
          'Registra una solicitud de un repuesto que el cliente consultó y NO existe en el catálogo/inventario (no usar si el repuesto sí existe en catálogo aunque tenga stock 0). Sirve para el reporte de análisis de compras.',
        parameters: {
          type: 'object',
          properties: {
            nombre_pieza: {
              type: 'string',
              description: 'Nombre claro y limpio de la autoparte solicitada (ej: Alternador, Pastillas de freno delanteras)',
            },
            marca_vehiculo: {
              type: 'string',
              description: 'Marca del vehículo si el cliente la indicó (ej: Toyota, Nissan, Mitsubishi)',
            },
            modelo_vehiculo: {
              type: 'string',
              description: 'Modelo del vehículo si el cliente lo indicó (ej: Corolla, Hilux, Yaris)',
            },
            anio: {
              type: 'number',
              description: 'Año del vehículo SOLO si el cliente lo indicó explícitamente. Omitir si no mencionó el año.',
            },
            codigo_referencia: {
              type: 'string',
              description: 'Código OEM o número de parte si el cliente lo proporcionó',
            },
            categoria: {
              type: 'string',
              description: 'Categoría estimada del repuesto (ej: Frenos, Motor, Suspensión, Eléctrico, Filtros, Carrocería)',
            },
            cantidad_solicitada: {
              type: 'number',
              description: 'Cantidad de unidades solicitadas (por defecto 1)',
            },
            ubicacion_cliente: {
              type: 'string',
              description: 'Ciudad o zona mencionada por el cliente, si aplica',
            },
          },
          required: ['nombre_pieza'],
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'escalar_a_humano',
        description:
          'Transfiere la conversación a un asesor comercial humano cuando el cliente lo solicita o surgen casos complejos fuera del catálogo.',
        parameters: {
          type: 'object',
          properties: {
            motivo: {
              type: 'string',
              description: 'Razón de la transferencia a un asesor humano',
            },
          },
          required: ['motivo'],
        },
      },
    },
  ];

  constructor(
    @InjectRepository(Conversacion)
    private readonly convRepository: Repository<Conversacion>,
    @InjectRepository(Mensaje)
    private readonly mensajeRepository: Repository<Mensaje>,
    @InjectRepository(Sku)
    private readonly skuRepository: Repository<Sku>,
    @InjectRepository(Cliente)
    private readonly clienteRepository: Repository<Cliente>,
    @InjectRepository(Compatibilidad)
    private readonly compatRepository: Repository<Compatibilidad>,
    @InjectRepository(SkuImagen)
    private readonly skuImagenRepository: Repository<SkuImagen>,
    private readonly storageService: StorageService,
    private readonly ordenService: OrdenService,
    private readonly deepSeekService: DeepSeekService,
    private readonly mailService: MailService,
    private readonly baileysService: BaileysService,
    private readonly demandaService: DemandaService,
    private readonly configSistemaService: ConfiguracionSistemaService,
  ) {}

  private isProcessingOutbox = false;

  /** Imágenes que el bot debe enviar tras su respuesta de texto (por conversación). */
  private readonly imagenesBotPendientes = new Map<
    string,
    Array<{ imagenId: string; skuId: string; caption: string }>
  >();

  onModuleInit() {
    this.logger.log('Conectando listeners de WhatsApp (mensajes, cola de salida y receipts)...');

    // 1. Recepción de mensajes entrantes (en vivo y acumulados offline)
    this.baileysService.onMessage(async (msg) => {
      await this.handleIncomingWhatsappMessage(msg);
    });

    // 2. Verificación de entrega y lectura (Receipts de WhatsApp)
    this.baileysService.onMessageStatusUpdate(async (idWhatsapp, status) => {
      // 2: SERVER_ACK, 3: DELIVERY_ACK (entregado), 4: READ (leído)
      let nuevoEstado: string | null = null;
      if (status === 3) nuevoEstado = 'entregado';
      if (status === 4) nuevoEstado = 'leido';

      if (nuevoEstado) {
        await this.mensajeRepository.update(
          { id_whatsapp: idWhatsapp },
          { estado_envio: nuevoEstado },
        );
        this.logger.debug(`[Receipts] Mensaje WA ${idWhatsapp} actualizado a '${nuevoEstado}'`);
      }
    });

    // 3. Al reconectar WhatsApp, vaciar inmediatamente la cola outbox
    this.baileysService.onConnected(async () => {
      this.logger.log('[Outbox] WhatsApp conectado. Despachando mensajes pendientes en cola...');
      await this.procesarColaSalida();
    });

    // 4. Barrido periódico de seguridad cada 45s para mensajes pendientes
    setInterval(() => {
      if (this.baileysService.isConnected()) {
        this.procesarColaSalida().catch(() => {});
      }
    }, 45000);
  }

  /**
   * Verifica si el último mensaje activo de la conversación pertenece al cliente
   * (es decir, si hay uno o más mensajes del cliente pendientes de respuesta).
   */
  private async tieneMensajesPendientesDelCliente(
    conversacionId: string,
    includePending = true,
  ): Promise<boolean> {
    const excludedStates = includePending ? ['fallido'] : ['fallido', 'pendiente'];

    const ultimoMensaje = await this.mensajeRepository
      .createQueryBuilder('m')
      .where('m.conversacion_id = :conversacionId', { conversacionId })
      .andWhere('m.estado_envio NOT IN (:...excludedStates)', { excludedStates })
      .orderBy('m.timestamp', 'DESC')
      .addOrderBy('m.id', 'DESC')
      .getOne();

    return ultimoMensaje?.rol === MessageRole.USER;
  }

  /**
   * Verifica si la conversación tiene al menos un mensaje previo del cliente.
   */
  private async existeMensajeDelCliente(conversacionId: string): Promise<boolean> {
    const count = await this.mensajeRepository.count({
      where: {
        conversacion_id: conversacionId,
        rol: MessageRole.USER,
      },
    });
    return count > 0;
  }

  /**
   * Encola un mensaje para ser enviado a través de WhatsApp.
   * Si WhatsApp está conectado, se despacha inmediatamente;
   * si está desconectado, queda en BD con estado_envio = 'pendiente'
   * y se enviará automáticamente tan pronto se restablezca la conexión.
   */
  async encolarMensajeSalida(
    conversacionId: string,
    rol: MessageRole,
    contenido: string,
  ): Promise<Mensaje> {
    const msg = await this.guardarMensaje(
      conversacionId,
      rol,
      contenido,
      undefined,
      'pendiente',
    );

    // Intentar despachar inmediatamente en segundo plano
    this.procesarColaSalida().catch((err) => {
      this.logger.error(`Error procesando cola de salida: ${err?.message}`);
    });

    return msg;
  }

  /**
   * Encola un mensaje de imagen (foto de repuesto) para envío por WhatsApp.
   */
  async encolarMensajeImagenSalida(
    conversacionId: string,
    rol: MessageRole,
    caption: string,
    mediaObjectKey: string,
    mediaUrl: string,
    skuId?: string,
  ): Promise<Mensaje> {
    const msg = this.mensajeRepository.create({
      conversacion_id: conversacionId,
      rol,
      contenido: caption || '',
      id_whatsapp: null,
      estado_envio: 'pendiente',
      tipo_mensaje: 'imagen',
      media_url: mediaUrl,
      media_object_key: mediaObjectKey,
      sku_id: skuId || null,
    });
    const saved = await this.mensajeRepository.save(msg);
    await this.convRepository.update(conversacionId, { updated_at: new Date() });

    this.procesarColaSalida().catch((err) => {
      this.logger.error(`Error procesando cola de salida: ${err?.message}`);
    });
    return saved;
  }

  private captionSku(sku: Sku): string {
    const precio = Number(sku.precio_base) || 0;
    return `${sku.nombre} - ${sku.marca}\nSKU: ${sku.sku_interno}\nPrecio: $${precio.toFixed(2)}`;
  }

  /**
   * Envío manual (panel) de imágenes de un SKU a una conversación.
   */
  async enviarImagenesSkuManual(
    conversacionId: string,
    skuId: string,
    imagenIds?: string[],
    captionPersonalizado?: string,
  ) {
    const conv = await this.convRepository.findOne({ where: { id: conversacionId } });
    if (!conv) {
      throw new NotFoundException(`Conversación con ID ${conversacionId} no encontrada`);
    }
    const sku = await this.skuRepository.findOne({ where: { id: skuId } });
    if (!sku) throw new NotFoundException(`SKU con ID '${skuId}' no encontrado`);

    const todas = await this.skuImagenRepository.find({ where: { sku_id: skuId } });
    if (todas.length === 0) {
      throw new BadRequestException('El SKU no tiene imágenes para enviar');
    }
    todas.sort((a, b) => Number(b.es_principal) - Number(a.es_principal) || a.orden - b.orden);

    let seleccion: SkuImagen[];
    if (imagenIds && imagenIds.length > 0) {
      seleccion = imagenIds.map((id) => {
        const img = todas.find((i) => i.id === id);
        if (!img) throw new BadRequestException(`La imagen ${id} no pertenece al SKU`);
        return img;
      });
    } else {
      seleccion = [todas[0]];
    }

    const caption = captionPersonalizado?.trim() || this.captionSku(sku);
    const creados: Mensaje[] = [];
    for (let i = 0; i < seleccion.length; i++) {
      const img = seleccion[i];
      creados.push(
        await this.encolarMensajeImagenSalida(
          conversacionId,
          MessageRole.HUMANO,
          i === 0 ? caption : '',
          img.object_key,
          this.storageService.buildRelativeSkuImageUrl(img.sku_id, img.filename),
          skuId,
        ),
      );
    }
    return creados.map((m) => this.mapMensaje(m));
  }

  private mapMensaje(m: Mensaje) {
    return {
      id: m.id,
      conversacion_id: m.conversacion_id,
      rol: m.rol,
      contenido: m.contenido,
      timestamp: m.timestamp.toISOString(),
      id_whatsapp: m.id_whatsapp,
      estado_envio: m.estado_envio as any,
      intentos_envio: m.intentos_envio,
      error_envio: m.error_envio,
      tipo_mensaje: (m.tipo_mensaje || 'texto') as 'texto' | 'imagen',
      media_url: m.media_url,
      sku_id: m.sku_id,
    };
  }

  /**
   * Despachador de la cola de mensajes pendientes (FIFO)
   */
  async procesarColaSalida(): Promise<void> {
    if (this.isProcessingOutbox) {
      return;
    }

    if (!this.baileysService.isConnected()) {
      const pendingCount = await this.mensajeRepository.count({
        where: { estado_envio: 'pendiente' },
      });
      if (pendingCount > 0) {
        this.logger.log(
          `[Outbox] WhatsApp no conectado. ${pendingCount} mensaje(s) retenidos en estado 'pendiente'.`,
        );
      }
      return;
    }

    this.isProcessingOutbox = true;

    try {
      // Buscar mensajes pendientes ordenados cronológicamente
      const pendientes = await this.mensajeRepository.find({
        where: { estado_envio: 'pendiente' },
        order: { timestamp: 'ASC' },
        take: 20,
      });

      if (pendientes.length === 0) {
        return;
      }

      this.logger.log(
        `[Outbox] Despachando ${pendientes.length} mensaje(s) pendientes de entrega...`,
      );

      for (const msg of pendientes) {
        if (!this.baileysService.isConnected()) {
          this.logger.warn('[Outbox] Conexión interrumpida durante el despacho. Pausando cola.');
          break;
        }

        const conv = await this.convRepository.findOne({
          where: { id: msg.conversacion_id },
        });

        if (!conv) {
          await this.mensajeRepository.update(msg.id, {
            estado_envio: 'fallido',
            error_envio: 'Conversación asociada no encontrada',
          });
          continue;
        }

        // Regla de seguridad: para enviar un mensaje debe existir al menos un mensaje previo del cliente.
        // Además, si el mensaje es del BOT, solo se envía si el cliente tiene mensajes pendientes sin contestar.
        const esImagen = msg.tipo_mensaje === 'imagen';
        if (msg.rol === MessageRole.BOT && !esImagen) {
          const hayPendientesCliente = await this.tieneMensajesPendientesDelCliente(
            conv.id,
            false,
          );
          if (!hayPendientesCliente) {
            await this.mensajeRepository.update(msg.id, {
              estado_envio: 'fallido',
              error_envio: 'Omitido: no hay mensajes pendientes del cliente sin contestar',
            });
            this.logger.log(
              `[Outbox] Mensaje BOT ${msg.id} omitido para [${conv.telefono}]: conversación ya contestada o sin mensaje del cliente.`,
            );
            continue;
          }
        } else if (msg.rol === MessageRole.HUMANO) {
          const tieneMensajeCliente = await this.existeMensajeDelCliente(conv.id);
          if (!tieneMensajeCliente) {
            await this.mensajeRepository.update(msg.id, {
              estado_envio: 'fallido',
              error_envio: 'Omitido: la conversación no tiene mensajes previos del cliente',
            });
            this.logger.log(
              `[Outbox] Mensaje HUMANO ${msg.id} omitido para [${conv.telefono}]: sin mensajes previos del cliente.`,
            );
            continue;
          }
        }

        const target = conv.jid || conv.telefono;
        let res: { success: boolean; messageId?: string; error?: string };
        if (esImagen && msg.media_object_key) {
          try {
            const buffer = await this.storageService.getFileBuffer(msg.media_object_key);
            const mime = msg.media_object_key.toLowerCase().endsWith('.png')
              ? 'image/png'
              : 'image/jpeg';
            res = await this.baileysService.enviarImagenDetallado(
              target,
              buffer,
              msg.contenido || undefined,
              mime,
            );
          } catch (e: any) {
            res = { success: false, error: `No se pudo leer la imagen: ${e?.message}` };
          }
        } else {
          res = await this.baileysService.enviarMensajeTextoDetallado(target, msg.contenido);
        }

        if (res.success) {
          await this.mensajeRepository.update(msg.id, {
            estado_envio: 'enviado',
            id_whatsapp: res.messageId || null,
            error_envio: null,
          });
          this.logger.log(
            `[Outbox] Mensaje ${msg.id} enviado exitosamente (ID WA: ${res.messageId})`,
          );
        } else {
          const nuevosIntentos = (msg.intentos_envio || 0) + 1;
          const esDefinitivo = nuevosIntentos >= 5;
          await this.mensajeRepository.update(msg.id, {
            intentos_envio: nuevosIntentos,
            estado_envio: esDefinitivo ? 'fallido' : 'pendiente',
            error_envio: res.error || 'Error al enviar por WhatsApp',
          });
          this.logger.warn(
            `[Outbox] Falló envío mensaje ${msg.id} (intento ${nuevosIntentos}/5): ${res.error}`,
          );
        }

        // Breve pausa para cumplir con rate-limits y evitar baneo de WhatsApp
        await new Promise((resolve) => setTimeout(resolve, 400));
      }
    } finally {
      this.isProcessingOutbox = false;
    }
  }

  /**
   * Procesa mensajes entrantes capturados por Baileys (en vivo y acumulados offline)
   */
  async handleIncomingWhatsappMessage(payload: IncomingMessagePayload) {
    try {
      // 1. Deduplicación por id_whatsapp para evitar reprocesar mensajes al sincronizar historial
      if (payload.id) {
        const existe = await this.mensajeRepository.findOne({
          where: { id_whatsapp: payload.id },
        });
        if (existe) {
          this.logger.debug(`[Deduplicación] Mensaje ${payload.id} ya existe en BD. Omitiendo duplicado.`);
          return;
        }
      }

      const safeDate =
        payload.timestamp && payload.timestamp.getTime() <= Date.now()
          ? payload.timestamp
          : new Date();

      // 2. Si es un mensaje saliente (fromMe, ej: respondido desde el teléfono o sincronizado en historial),
      // registrarlo en la conversación existente sin disparar el bot para que conste como contestado.
      if (payload.fromMe) {
        const cleanPhone = payload.telefono.replace(/\D/g, '');
        const convExistente = await this.convRepository.findOne({
          where: [{ jid: payload.jid }, { telefono: cleanPhone, canal: Channel.WHATSAPP }],
        });

        if (!convExistente) {
          return;
        }

        // Evitar duplicar el eco inmediato de un mensaje enviado por nuestro propio servicio
        const recienteMismoContenido = await this.mensajeRepository
          .createQueryBuilder('m')
          .where('m.conversacion_id = :convId', { convId: convExistente.id })
          .andWhere('m.rol IN (:...roles)', {
            roles: [MessageRole.BOT, MessageRole.HUMANO],
          })
          .andWhere('m.contenido = :contenido', { contenido: payload.texto })
          .andWhere('m.timestamp >= :desde', {
            desde: new Date(Date.now() - 15_000),
          })
          .orderBy('m.timestamp', 'DESC')
          .getOne();

        if (recienteMismoContenido) {
          if (!recienteMismoContenido.id_whatsapp && payload.id) {
            await this.mensajeRepository.update(recienteMismoContenido.id, {
              id_whatsapp: payload.id,
            });
          }
          return;
        }

        await this.mensajeRepository.save(
          this.mensajeRepository.create({
            conversacion_id: convExistente.id,
            rol: MessageRole.HUMANO,
            contenido: payload.texto,
            id_whatsapp: payload.id,
            estado_envio: 'entregado',
            timestamp: safeDate,
          }),
        );

        await this.convRepository.update(convExistente.id, { updated_at: new Date() });
        this.logger.debug(
          `[Sync Saliente] Respuesta manual registrada desde WhatsApp para [${payload.telefono}].`,
        );
        return;
      }

      const conv = await this.findOrCreateConversacion(payload.jid, payload.telefono);

      // 3. Guardar mensaje del usuario (garantizando orden cronológico no futuro)
      await this.mensajeRepository.save(
        this.mensajeRepository.create({
          conversacion_id: conv.id,
          rol: MessageRole.USER,
          contenido: payload.texto,
          id_whatsapp: payload.id,
          estado_envio: 'entregado',
          timestamp: safeDate,
        }),
      );

      await this.convRepository.update(conv.id, { updated_at: new Date() });

      // 4. Si el mensaje proviene de sincronización histórica/offline (ej: al desvincular y volver a vincular),
      // solo se archiva en BD y NUNCA dispara respuesta automática del bot.
      if (payload.isOfflineSync) {
        this.logger.log(
          `[Sync] Mensaje histórico/offline de [${payload.telefono}] (${safeDate.toISOString()}) archivado sin disparar bot.`,
        );
        return;
      }

      // Si está en control humano, no responder con el bot
      if (conv.estado === ConversationStatus.HUMANO) {
        this.logger.log(
          `Conversación [${payload.telefono}] está en modo HUMANO. Esperando respuesta manual.`,
        );
        return;
      }

      // Si estaba cerrada, reactivarla en modo bot
      if (conv.estado === ConversationStatus.CERRADA) {
        conv.estado = ConversationStatus.BOT;
        await this.convRepository.save(conv);
      }

      // 5. Evaluar si debe responder el bot:
      // Si es un mensaje antiguo (ej: más de 24 horas), solo se archiva y no se dispara respuesta tardía.
      const hace24Horas = Date.now() - 24 * 60 * 60 * 1000;
      if (payload.timestamp && payload.timestamp.getTime() < hace24Horas) {
        this.logger.log(
          `Mensaje recibido es anterior a 24h (${payload.timestamp.toISOString()}). Registrado en historial sin disparar bot.`,
        );
        return;
      }

      // 6. Verificar estrictamente que existan mensajes del cliente pendientes de contestar
      const puedeResponder = await this.tieneMensajesPendientesDelCliente(conv.id, true);
      if (!puedeResponder) {
        this.logger.log(
          `[Guard] Omitiendo respuesta automática para [${payload.telefono}]: no hay mensajes pendientes del cliente sin contestar.`,
        );
        return;
      }

      // 7. Procesar respuesta mediante DeepSeek o Asistente Heurístico
      const botResponse = await this.generarRespuestaBot(conv, payload.texto);

      if (botResponse && botResponse.trim()) {
        // Re-verificar antes de encolar por si un humano o el bot ya contestaron mientras se generaba la respuesta
        const siguePendiente = await this.tieneMensajesPendientesDelCliente(conv.id, true);
        if (!siguePendiente) {
          this.logger.log(
            `[Guard] Respuesta del bot descartada para [${payload.telefono}]: ya fue contestado mientras se procesaba.`,
          );
          return;
        }

        // Encolar respuesta del bot en la cola outbox segura
        await this.encolarMensajeSalida(conv.id, MessageRole.BOT, botResponse);
      }
      await this.despacharImagenesBot(conv.id);
    } catch (error: any) {
      this.logger.error(
        `Error procesando mensaje de WhatsApp de ${payload.telefono}: ${error?.message || error}`,
      );
    }
  }

  private async despacharImagenesBot(conversacionId: string) {
    const pendientes = this.imagenesBotPendientes.get(conversacionId);
    this.imagenesBotPendientes.delete(conversacionId);
    if (!pendientes || pendientes.length === 0) return;
    for (const p of pendientes) {
      const img = await this.skuImagenRepository.findOne({ where: { id: p.imagenId } });
      if (!img) continue;
      await this.encolarMensajeImagenSalida(
        conversacionId,
        MessageRole.BOT,
        p.caption,
        img.object_key,
        this.storageService.buildRelativeSkuImageUrl(img.sku_id, img.filename),
        p.skuId,
      );
    }
  }

  /**
   * Busca o crea la conversación asociada a un número de teléfono y JID
   */
  async findOrCreateConversacion(
    jid: string,
    telefono: string,
  ): Promise<Conversacion> {
    const cleanPhone = telefono.replace(/\D/g, '');
    let conv = await this.convRepository.findOne({
      where: [{ jid: jid }, { telefono: cleanPhone, canal: Channel.WHATSAPP }],
      relations: ['cliente', 'orden'],
    });

    if (!conv) {
      // Buscar si existe un cliente con este teléfono
      let cliente = await this.clienteRepository.findOne({
        where: { telefono: ILike(`%${cleanPhone.slice(-8)}%`) },
      });

      if (!cliente) {
        // Crear cliente preliminar
        cliente = this.clienteRepository.create({
          nombre: `Cliente WA ${cleanPhone.slice(-4)}`,
          telefono: cleanPhone,
        });
        await this.clienteRepository.save(cliente);
      }

      conv = this.convRepository.create({
        canal: Channel.WHATSAPP,
        telefono: cleanPhone,
        jid,
        estado: ConversationStatus.BOT,
        cliente_id: cliente.id,
      });

      await this.convRepository.save(conv);
    } else {
      let needsSave = false;
      if (!conv.jid || conv.jid !== jid) {
        conv.jid = jid;
        needsSave = true;
      }
      if (
        cleanPhone &&
        cleanPhone !== conv.telefono &&
        !conv.telefono.includes(cleanPhone)
      ) {
        conv.telefono = cleanPhone;
        needsSave = true;
      }
      if (needsSave) {
        await this.convRepository.save(conv);
      }
    }

    return conv;
  }


  async guardarMensaje(
    conversacionId: string,
    rol: MessageRole,
    contenido: string,
    idWhatsapp?: string | null,
    estadoEnvio: string = 'enviado',
  ): Promise<Mensaje> {
    const msg = this.mensajeRepository.create({
      conversacion_id: conversacionId,
      rol,
      contenido,
      id_whatsapp: idWhatsapp || null,
      estado_envio: estadoEnvio,
    });
    const saved = await this.mensajeRepository.save(msg);

    // Actualizar updated_at de la conversación
    await this.convRepository.update(conversacionId, {
      updated_at: new Date(),
    });

    return saved;
  }

  /**
   * Genera la respuesta del Bot utilizando DeepSeek con Tool Calling o motor heurístico
   */
  private async generarRespuestaBot(
    conv: Conversacion,
    ultimoMensaje: string,
  ): Promise<string> {
    // 1. Obtener historial reciente de mensajes (los más recientes primero y luego orden cronológico)
    const historialRaw = await this.mensajeRepository.find({
      where: { conversacion_id: conv.id },
      order: { timestamp: 'DESC' },
      take: 8,
    });
    const historial = historialRaw.reverse();

    // 2. Si DeepSeek está configurado, usar Function Calling nativo
    if (this.deepSeekService.isReady()) {
      try {
        const configDemanda = await this.configSistemaService.getConfiguracionDemanda();
        const reglaNoCatalogado = configDemanda.bot_permitir_encargos
          ? `7. Si tras buscar en inventario confirmas que NO tenemos registrado ese repuesto en el catálogo (ya sea porque la búsqueda devolvió 0 resultados o porque los resultados aproximados no corresponden a la pieza pedida — NO aplica si el SKU existe con stock 0), llama obligatoriamente a "registrar_producto_no_encontrado" (incluye "anio" SOLO si el cliente indicó el año del vehículo). Luego informa amablemente que actualmente no lo tenemos en stock, que quedó registrado para análisis del departamento de compras, y ofrece la opción de gestionarlo por encargo (si el cliente acepta, usa "escalar_a_humano").`
          : `7. Si tras buscar en inventario confirmas que NO tenemos registrado ese repuesto en el catálogo (ya sea porque la búsqueda devolvió 0 resultados o porque los resultados aproximados no corresponden a la pieza pedida — NO aplica si el SKU existe con stock 0), llama obligatoriamente a "registrar_producto_no_encontrado" (incluye "anio" SOLO si el cliente indicó el año del vehículo). Luego informa amablemente que actualmente no lo tenemos en stock y que su solicitud quedó registrada para ser analizada por el departamento de compras. NO ofrezcas pedidos por encargo.`;

        const systemPrompt = `Eres el asistente virtual oficial de "Tokugawa Spare Parts", una prestigiosa tienda de repuestos y autopartes para vehículos japoneses (Toyota, Nissan, Mitsubishi, Honda, Mazda, etc.) en Venezuela.
Tu objetivo es ayudar al cliente a encontrar repuestos, verificar disponibilidad y precio, y tomar sus datos para generar una orden de compra pendiente.
Normas clave:
1. Sé amable, conciso, técnico y servicial. Usa emojis moderados (🚗, ⚙️, 📦).
2. Para consultas de repuestos, usa la herramienta "buscar_repuesto" o "consultar_disponibilidad" y toma siempre en cuenta el campo "descripcion" del SKU (especificaciones técnicas, medidas, posición, notas o detalles adicionales) y el campo "ubicacion" (sede o almacén donde se encuentra el stock) para dar respuestas más precisas al cliente.
3. NUNCA confirmes pagos automáticamente ni solicites datos bancarios sensibles. Explica que la orden queda registrada en estado pendiente y un asesor humano validará el pago.
4. Para generar una orden, recopila: Nombre completo, Teléfono, Tipo de entrega (retiro en tienda, delivery o encomienda nacional) y Dirección. Una vez confirmados los productos, usa "crear_orden_pendiente".
5. Si el cliente pide ver fotos de un repuesto disponible, usa "enviar_imagen_repuesto" (solo si la herramienta de búsqueda indica tiene_imagenes=true; máximo 3 fotos) y avísale que le enviarás las fotos.
6. Si el cliente pregunta en qué sede o ubicación está disponible un repuesto, consulta por nuestras sedes o desea saber cuál es la sede más cercana (por ejemplo para retiro en tienda), usa "consultar_ubicaciones_stock" y/o el campo "ubicacion" devuelto por las herramientas. Si el cliente no ha indicado su ciudad o zona, pregúntasela para recomendarle la sede más cercana con stock disponible. Nunca inventes sedes ni ubicaciones que no aparezcan en las herramientas.
${reglaNoCatalogado}
8. Si el cliente pide hablar con una persona o tiene un problema no resuelto, usa "escalar_a_humano".`;

        const messages: any[] = [{ role: 'system', content: systemPrompt }];

        for (const m of historial) {
          // Omitir si es exactamente el último mensaje que se va a procesar ahora
          if (m.rol === MessageRole.USER && m.contenido === ultimoMensaje) {
            continue;
          }
          const content =
            m.contenido?.trim() ||
            (m.tipo_mensaje === 'imagen' ? '[Imagen de repuesto enviada]' : '');
          if (!content) continue;
          messages.push({
            role: m.rol === MessageRole.USER ? 'user' : 'assistant',
            content,
          });
        }

        // Siempre garantizar que el último mensaje sea la consulta del usuario
        messages.push({
          role: 'user',
          content: ultimoMensaje,
        });

        let currentCompletion = await this.deepSeekService.chatCompletion({
          messages,
          tools: this.botTools,
          tool_choice: 'auto',
          temperature: 0.3,
        });

        let iterations = 0;
        const maxToolIterations = 3;

        while (
          currentCompletion?.tool_calls &&
          currentCompletion.tool_calls.length > 0 &&
          iterations < maxToolIterations
        ) {
          iterations++;

          messages.push({
            role: 'assistant',
            content: currentCompletion.content || '',
            tool_calls: currentCompletion.tool_calls,
            ...((currentCompletion as any).reasoning_content
              ? { reasoning_content: (currentCompletion as any).reasoning_content }
              : {}),
          });

          for (const rawToolCall of currentCompletion.tool_calls) {
            const toolCall = rawToolCall as any;
            const name = toolCall.function?.name;
            let args: any = {};
            try {
              args = JSON.parse(toolCall.function?.arguments || '{}');
            } catch {
              args = {};
            }

            this.logger.log(
              `DeepSeek invocó tool [iteración ${iterations}]: ${name} con args: ${JSON.stringify(args)}`,
            );

            const toolResult = await this.ejecutarTool(name, args, conv, ultimoMensaje);

            messages.push({
              role: 'tool',
              tool_call_id: toolCall.id,
              content: JSON.stringify(toolResult),
            });
          }

          const isLast = iterations >= maxToolIterations;
          currentCompletion = await this.deepSeekService.chatCompletion({
            messages,
            ...(isLast ? { tool_choice: 'none' } : { tools: this.botTools }),
            temperature: 0.3,
          });
        }

        let responseContent = currentCompletion?.content || '';

        // Si quedó vacío tras ejecutar herramientas, solicitar redacción final sin herramientas
        if (!responseContent.trim()) {
          const finalTurn = await this.deepSeekService.chatCompletion({
            messages,
            tool_choice: 'none',
            temperature: 0.3,
          });
          responseContent = finalTurn?.content || responseContent;
        }

        // Sanitizar cualquier token especial residual
        responseContent = responseContent
          .replace(/<｜｜DSML｜｜[\s\S]*?<\/｜｜DSML｜｜tool_calls>/g, '')
          .replace(/<｜｜.*?｜｜>/g, '')
          .trim();

        if (responseContent) {
          return responseContent;
        }
      } catch (err: any) {
        this.logger.warn(
          `Fallo en DeepSeek chatCompletion, recurriendo a motor local: ${err?.message}`,
        );
      }
    }

    // 3. Motor Heurístico Asistido (Fallback de Alta Disponibilidad)
    return await this.motorHeuristico(conv, ultimoMensaje);
  }

  /**
   * Ejecutor de herramientas (Function Calling)
   */
  private urlImagenPrincipal(sku: Sku): string | null {
    const imgs = sku.imagenes || [];
    if (imgs.length === 0) return null;
    const principal =
      imgs.find((i) => i.es_principal) ||
      [...imgs].sort((a, b) => a.orden - b.orden)[0];
    return this.storageService.buildPublicSkuImageUrl(principal.sku_id, principal.filename);
  }

  private cleanSearchTerm(t: string): string {
    return t
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]/g, ' ')
      .trim();
  }

  private normalizeSearchWords(q: string): string[] {
    return this.cleanSearchTerm(q)
      .split(/\s+/)
      .map((w) => (w.endsWith('s') && w.length > 3 ? w.slice(0, -1) : w))
      .filter((w) => w.length >= 3);
  }

  private async ejecutarTool(
    name: string,
    args: any,
    conv: Conversacion,
    ultimoMensaje?: string,
  ): Promise<any> {
    if (name === 'buscar_repuesto') {
      const q = (args.query || args.producto || '').trim();
      const words = this.normalizeSearchWords(q);

      const qb = this.skuRepository
        .createQueryBuilder('s')
        .leftJoin('s.compatibilidades', 'c')
        .where('s.activo = true');

      if (words.length > 0) {
        words.forEach((word, idx) => {
          qb.andWhere(
            `(TRANSLATE(LOWER(s.nombre), 'áéíóúÁÉÍÓÚ', 'aeiouaeiou') LIKE :w${idx} OR TRANSLATE(LOWER(COALESCE(s.descripcion, '')), 'áéíóúÁÉÍÓÚ', 'aeiouaeiou') LIKE :w${idx} OR LOWER(s.sku_interno) LIKE :w${idx} OR LOWER(s.marca) LIKE :w${idx} OR LOWER(c.modelo) LIKE :w${idx} OR LOWER(c.marca_vehiculo) LIKE :w${idx})`,
            { [`w${idx}`]: `%${word}%` },
          );
        });
      }

      qb.leftJoinAndSelect('s.imagenes', 'img');
      let skus = await qb.take(args.ubicacion ? 15 : 5).getMany();

      // Si no hubo resultados con todas las palabras, intentar búsqueda más amplia con coincidencia en cualquiera
      if (skus.length === 0 && words.length > 1) {
        const fallbackQb = this.skuRepository
          .createQueryBuilder('s')
          .leftJoin('s.compatibilidades', 'c')
          .leftJoinAndSelect('s.imagenes', 'img')
          .where('s.activo = true');

        const orClauses = words.map(
          (_, idx) =>
            `(TRANSLATE(LOWER(s.nombre), 'áéíóúÁÉÍÓÚ', 'aeiouaeiou') LIKE :ow${idx} OR TRANSLATE(LOWER(COALESCE(s.descripcion, '')), 'áéíóúÁÉÍÓÚ', 'aeiouaeiou') LIKE :ow${idx} OR LOWER(s.sku_interno) LIKE :ow${idx} OR LOWER(s.marca) LIKE :ow${idx})`,
        );
        fallbackQb.andWhere(`(${orClauses.join(' OR ')})`, words.reduce((acc, w, i) => ({ ...acc, [`ow${i}`]: `%${w}%` }), {}));
        skus = await fallbackQb.take(args.ubicacion ? 15 : 5).getMany();
      }

      if (args.ubicacion && skus.length > 1) {
        const ubNorm = this.cleanSearchTerm(String(args.ubicacion));
        if (ubNorm) {
          skus.sort((a, b) => {
            const aMatch = a.ubicacion && this.cleanSearchTerm(a.ubicacion).includes(ubNorm) ? 1 : 0;
            const bMatch = b.ubicacion && this.cleanSearchTerm(b.ubicacion).includes(ubNorm) ? 1 : 0;
            return bMatch - aMatch;
          });
        }
        skus = skus.slice(0, 5);
      }

      return {
        encontrados: skus.map((s) => ({
          id: s.id,
          sku_interno: s.sku_interno,
          nombre: s.nombre,
          marca: s.marca,
          descripcion: s.descripcion || null,
          precio: Number(s.precio_base),
          stock_actual: s.stock_actual,
          disponible: s.stock_actual > 0,
          ubicacion: s.ubicacion || null,
          tiene_imagenes: (s.imagenes?.length || 0) > 0,
          cantidad_imagenes: s.imagenes?.length || 0,
          imagen_principal_url: this.urlImagenPrincipal(s),
        })),
      };
    }

    if (name === 'consultar_disponibilidad') {
      let sku: Sku | null = null;
      if (args.sku_id) {
        sku = await this.skuRepository.findOne({ where: { id: args.sku_id }, relations: ['imagenes'] });
      } else if (args.sku_interno) {
        sku = await this.skuRepository.findOne({ where: { sku_interno: args.sku_interno }, relations: ['imagenes'] });
      } else if (args.producto || args.query) {
        const searchRes = await this.ejecutarTool(
          'buscar_repuesto',
          { query: args.producto || args.query, marca_vehiculo: args.marca_vehiculo, modelo: args.modelo },
          conv,
        );
        if (searchRes.encontrados?.length > 0) {
          const first = searchRes.encontrados[0];
          sku = await this.skuRepository.findOne({ where: { id: first.id }, relations: ['imagenes'] });
        }
      }

      if (!sku) {
        return { encontrado: false, mensaje: 'Repuesto no encontrado en catálogo' };
      }

      return {
        encontrado: true,
        sku_id: sku.id,
        sku_interno: sku.sku_interno,
        nombre: sku.nombre,
        marca: sku.marca,
        descripcion: sku.descripcion || null,
        precio: Number(sku.precio_base),
        stock: sku.stock_actual,
        disponible: sku.stock_actual > 0,
        ubicacion: sku.ubicacion || null,
        tiene_imagenes: (sku.imagenes?.length || 0) > 0,
        cantidad_imagenes: sku.imagenes?.length || 0,
        imagen_principal_url: this.urlImagenPrincipal(sku),
      };
    }

    if (name === 'consultar_ubicaciones_stock') {
      const soloDisponibles = args.solo_disponibles !== false;

      // Caso 1: Consulta por SKU específico (sku_id o sku_interno)
      if (args.sku_id || args.sku_interno) {
        let sku: Sku | null = null;
        if (args.sku_id) {
          sku = await this.skuRepository.findOne({
            where: { id: args.sku_id, activo: true },
          });
        } else if (args.sku_interno) {
          sku = await this.skuRepository.findOne({
            where: {
              sku_interno: ILike(String(args.sku_interno).trim()),
              activo: true,
            },
          });
        }

        if (!sku) {
          return {
            encontrado: false,
            mensaje: 'Repuesto no encontrado en catálogo',
            ubicaciones_con_stock: [],
          };
        }

        const ubicacion = sku.ubicacion?.trim() || null;
        return {
          encontrado: true,
          repuestos: [
            {
              sku_id: sku.id,
              sku_interno: sku.sku_interno,
              nombre: sku.nombre,
              marca: sku.marca,
              precio: Number(sku.precio_base),
              stock_actual: sku.stock_actual,
              disponible: sku.stock_actual > 0,
              ubicacion: ubicacion || 'Sin ubicación especificada',
            },
          ],
          ubicaciones_con_stock: sku.stock_actual > 0 && ubicacion ? [ubicacion] : [],
          ...(!ubicacion
            ? { nota: 'Este repuesto no tiene una sede o ubicación específica registrada.' }
            : {}),
        };
      }

      // Caso 2: Consulta por nombre/palabra clave de repuesto
      const q = (args.query || args.producto || '').trim();
      if (q) {
        const words = this.normalizeSearchWords(q);
        const qb = this.skuRepository
          .createQueryBuilder('s')
          .leftJoin('s.compatibilidades', 'c')
          .where('s.activo = true');

        if (words.length > 0) {
          words.forEach((word, idx) => {
            qb.andWhere(
              `(TRANSLATE(LOWER(s.nombre), 'áéíóúÁÉÍÓÚ', 'aeiouaeiou') LIKE :w${idx} OR TRANSLATE(LOWER(COALESCE(s.descripcion, '')), 'áéíóúÁÉÍÓÚ', 'aeiouaeiou') LIKE :w${idx} OR LOWER(s.sku_interno) LIKE :w${idx} OR LOWER(s.marca) LIKE :w${idx} OR LOWER(c.modelo) LIKE :w${idx} OR LOWER(c.marca_vehiculo) LIKE :w${idx})`,
              { [`w${idx}`]: `%${word}%` },
            );
          });
        }

        let skus = await qb.orderBy('s.stock_actual', 'DESC').take(15).getMany();

        if (skus.length === 0 && words.length > 1) {
          const fallbackQb = this.skuRepository
            .createQueryBuilder('s')
            .leftJoin('s.compatibilidades', 'c')
            .where('s.activo = true');

          const orClauses = words.map(
            (_, idx) =>
              `(TRANSLATE(LOWER(s.nombre), 'áéíóúÁÉÍÓÚ', 'aeiouaeiou') LIKE :ow${idx} OR TRANSLATE(LOWER(COALESCE(s.descripcion, '')), 'áéíóúÁÉÍÓÚ', 'aeiouaeiou') LIKE :ow${idx} OR LOWER(s.sku_interno) LIKE :ow${idx} OR LOWER(s.marca) LIKE :ow${idx})`,
          );
          fallbackQb.andWhere(
            `(${orClauses.join(' OR ')})`,
            words.reduce((acc, w, i) => ({ ...acc, [`ow${i}`]: `%${w}%` }), {}),
          );
          skus = await fallbackQb.orderBy('s.stock_actual', 'DESC').take(15).getMany();
        }

        if (skus.length === 0) {
          return {
            encontrado: false,
            mensaje: 'No se encontraron repuestos que coincidan con la búsqueda.',
            ubicaciones_con_stock: [],
            por_ubicacion: [],
          };
        }

        const conStock = skus.filter((s) => s.stock_actual > 0);
        const lista = soloDisponibles && conStock.length > 0 ? conStock : skus;

        const agrupado = new Map<
          string,
          {
            ubicacion: string;
            stock_total: number;
            repuestos: Array<{
              sku_id: string;
              sku_interno: string;
              nombre: string;
              marca: string;
              precio: number;
              stock_actual: number;
              disponible: boolean;
            }>;
          }
        >();

        for (const s of lista) {
          const key = s.ubicacion?.trim() || 'Sin ubicación especificada';
          const entry = agrupado.get(key) || {
            ubicacion: key,
            stock_total: 0,
            repuestos: [],
          };
          entry.stock_total += s.stock_actual;
          entry.repuestos.push({
            sku_id: s.id,
            sku_interno: s.sku_interno,
            nombre: s.nombre,
            marca: s.marca,
            precio: Number(s.precio_base),
            stock_actual: s.stock_actual,
            disponible: s.stock_actual > 0,
          });
          agrupado.set(key, entry);
        }

        const porUbicacion = Array.from(agrupado.values()).sort(
          (a, b) => b.stock_total - a.stock_total,
        );
        const ubicacionesConStock = porUbicacion
          .filter((u) => u.stock_total > 0 && u.ubicacion !== 'Sin ubicación especificada')
          .map((u) => u.ubicacion);

        return {
          encontrado: true,
          ubicaciones_con_stock: ubicacionesConStock,
          por_ubicacion: porUbicacion,
        };
      }

      // Caso 3: Listar todas las ubicaciones/sedes registradas con inventario
      const rawUbicaciones = await this.skuRepository
        .createQueryBuilder('s')
        .select("NULLIF(TRIM(s.ubicacion), '')", 'ubicacion')
        .addSelect('COUNT(s.id)', 'total_skus')
        .addSelect('SUM(CASE WHEN s.stock_actual > 0 THEN 1 ELSE 0 END)', 'skus_disponibles')
        .addSelect('COALESCE(SUM(s.stock_actual), 0)', 'unidades_totales')
        .where('s.activo = true')
        .andWhere("NULLIF(TRIM(s.ubicacion), '') IS NOT NULL")
        .groupBy("NULLIF(TRIM(s.ubicacion), '')")
        .orderBy('skus_disponibles', 'DESC')
        .getRawMany();

      const filtradas = soloDisponibles
        ? rawUbicaciones.filter((r) => Number(r.skus_disponibles) > 0)
        : rawUbicaciones;
      const resultado = filtradas.length > 0 ? filtradas : rawUbicaciones;

      return {
        total_ubicaciones: resultado.length,
        ubicaciones: resultado.map((r) => ({
          ubicacion: r.ubicacion,
          skus_disponibles: Number(r.skus_disponibles) || 0,
          total_skus: Number(r.total_skus) || 0,
          unidades_totales: Number(r.unidades_totales) || 0,
        })),
        ...(resultado.length === 0
          ? { nota: 'No hay ubicaciones o sedes específicas registradas actualmente en el inventario.' }
          : {}),
      };
    }

    if (name === 'enviar_imagen_repuesto') {
      let sku: Sku | null = null;
      if (args.sku_id) {
        sku = await this.skuRepository.findOne({ where: { id: args.sku_id }, relations: ['imagenes'] });
      } else if (args.sku_interno) {
        sku = await this.skuRepository.findOne({
          where: { sku_interno: String(args.sku_interno).toUpperCase().trim() },
          relations: ['imagenes'],
        });
      }
      if (!sku) return { enviado: false, mensaje: 'Repuesto no encontrado en catálogo' };
      const imgs = [...(sku.imagenes || [])].sort(
        (a, b) => Number(b.es_principal) - Number(a.es_principal) || a.orden - b.orden,
      );
      if (imgs.length === 0) {
        return { enviado: false, mensaje: 'Este repuesto aún no tiene fotos cargadas' };
      }
      const cantidad = Math.max(1, Math.min(3, Number(args.cantidad) || 1));
      const elegidas = imgs.slice(0, cantidad);
      const cola = this.imagenesBotPendientes.get(conv.id) || [];
      elegidas.forEach((img, i) =>
        cola.push({ imagenId: img.id, skuId: sku!.id, caption: i === 0 ? this.captionSku(sku!) : '' }),
      );
      this.imagenesBotPendientes.set(conv.id, cola.slice(0, 3));
      return {
        enviado: true,
        cantidad_fotos: elegidas.length,
        mensaje: 'Las fotos se enviarán al cliente justo después de tu respuesta.',
      };
    }

    if (name === 'crear_orden_pendiente') {
      try {
        const dto: CreateOrdenDto = {
          canal: Channel.WHATSAPP,
          cliente_nuevo: {
            nombre: args.nombre_cliente,
            telefono: args.telefono_cliente || conv.telefono,
            direccion: args.direccion_entrega || '',
          },
          tipo_entrega:
            args.tipo_entrega === 'delivery'
              ? DeliveryType.DELIVERY
              : args.tipo_entrega === 'encomienda'
                ? DeliveryType.ENCOMIENDA
                : DeliveryType.RETIRO,
          direccion_entrega: args.direccion_entrega || 'N/A',
          metodo_pago: 'WhatsApp (Por Confirmar)',
          estado_pago: PaymentStatus.PENDIENTE,
          items: args.items.map((it: any) => ({
            sku_id: it.sku_id,
            cantidad: Number(it.cantidad) || 1,
            precio_unitario: Number(it.precio_unitario) || 10,
          })),
        };

        const orden = await this.ordenService.create(dto);

        // Asociar la orden a la conversación
        await this.convRepository.update(conv.id, { orden_id: orden.id });

        // Enviar alerta al equipo por correo
        await this.mailService.sendWhatsappEscalationAlert(
          'ventas@tokugawaspareparts.com',
          conv.telefono,
          `Nueva Orden WhatsApp generada (#${orden.numero_orden}) por $${Number(orden.total).toFixed(2)}`,
          `Cliente: ${args.nombre_cliente}`,
        );

        return {
          exito: true,
          numero_orden: orden.numero_orden,
          total: Number(orden.total),
          estado: orden.estado,
          mensaje:
            'Orden creada con éxito. Indicar datos de pago móvil y cuenta bancaria al cliente.',
        };
      } catch (e: any) {
        return {
          exito: false,
          error: e.message || 'Error al generar la orden',
        };
      }
    }

    if (name === 'registrar_producto_no_encontrado') {
      try {
        const res = await this.demandaService.registrarConsultaNoCatalogada({
          nombre_pieza: args.nombre_pieza || ultimoMensaje || 'Repuesto solicitado',
          marca_vehiculo: args.marca_vehiculo || null,
          modelo_vehiculo: args.modelo_vehiculo || null,
          anio_vehiculo: args.anio ?? null,
          codigo_referencia: args.codigo_referencia || null,
          categoria: args.categoria || null,
          cantidad_solicitada: args.cantidad_solicitada || 1,
          ubicacion_solicitada: args.ubicacion_cliente || null,
          texto_consulta_original: ultimoMensaje || args.nombre_pieza || '',
          conversacion_id: conv.id,
          cliente_id: conv.cliente_id || null,
          telefono: conv.telefono || null,
        });
        const configDemanda = await this.configSistemaService.getConfiguracionDemanda();
        return {
          ...res,
          permitir_encargos: configDemanda.bot_permitir_encargos,
          mensaje: configDemanda.bot_permitir_encargos
            ? 'Solicitud registrada para el departamento de compras. Puedes ofrecer al cliente gestionarlo por encargo con un asesor.'
            : 'Solicitud registrada para el departamento de compras. Informa al cliente que actualmente no está en stock y que será evaluado por compras (no ofrecer encargo).',
        };
      } catch (e: any) {
        return {
          registrado: false,
          error: e?.message || 'No se pudo registrar la solicitud',
        };
      }
    }

    if (name === 'escalar_a_humano') {
      conv.estado = ConversationStatus.HUMANO;
      await this.convRepository.save(conv);

      await this.mailService.sendWhatsappEscalationAlert(
        'soporte@tokugawaspareparts.com',
        conv.telefono,
        args.motivo || 'Solicitud de atención humana',
      );

      return {
        escalado: true,
        mensaje: 'La conversación ha sido transferida exitosamente a un asesor humano.',
      };
    }

    return { error: 'Herramienta no implementada' };
  }

  /**
   * Motor heurístico en caso de no tener API key activa de DeepSeek
   */
  private async motorHeuristico(
    conv: Conversacion,
    mensaje: string,
  ): Promise<string> {
    const texto = mensaje.toLowerCase().trim();

    // 1. Solicitud de humano
    if (
      texto.includes('humano') ||
      texto.includes('asesor') ||
      texto.includes('persona') ||
      texto.includes('hablar con alguien')
    ) {
      conv.estado = ConversationStatus.HUMANO;
      await this.convRepository.save(conv);
      await this.mailService.sendWhatsappEscalationAlert(
        'soporte@tokugawaspareparts.com',
        conv.telefono,
        'Cliente solicitó hablar con un asesor humano',
        mensaje,
      );
      return 'Entendido. He transferido esta conversación a uno de nuestros asesores de ventas humanos 👨‍🔧. En breve se comunicarán contigo por este medio.';
    }

    // 2. Saludos
    if (
      texto === 'hola' ||
      texto === 'buenas' ||
      texto.startsWith('buen dia') ||
      texto.startsWith('buenas tardes') ||
      texto.startsWith('buenas noches')
    ) {
      return `¡Hola! Bienvenido a *Tokugawa Spare Parts* 🚗⚙️. Tu tienda de repuestos de confianza.\n\n¿Qué repuesto necesitas el día de hoy? Puedes indicarme el nombre de la pieza y para qué vehículo (marca, modelo y año) lo buscas.`;
    }

    // 3. Búsqueda en el catálogo
    const skus = await this.skuRepository
      .createQueryBuilder('s')
      .where('s.activo = true')
      .andWhere(
        '(:q ILIKE ANY(STRING_TO_ARRAY(LOWER(s.nombre), \' \')) OR LOWER(s.nombre) LIKE :term OR LOWER(COALESCE(s.descripcion, \'\')) LIKE :term OR LOWER(s.marca) LIKE :term OR LOWER(s.sku_interno) LIKE :term)',
        { q: texto, term: `%${texto}%` },
      )
      .take(4)
      .getMany();

    if (skus.length > 0) {
      const lista = skus
        .map(
          (s) =>
            `• *${s.nombre}* (${s.marca})\n  Código: \`${s.sku_interno}\`${s.descripcion ? `\n  Descripción: ${s.descripcion}` : ''}${s.ubicacion ? `\n  Ubicación: ${s.ubicacion}` : ''}\n  Precio: *$${Number(s.precio_base).toFixed(2)}*\n  Stock: ${s.stock_actual > 0 ? `✅ ${s.stock_actual} disp.` : '❌ Agotado'}`,
        )
        .join('\n\n');

      return `He encontrado las siguientes opciones en nuestro inventario 📦:\n\n${lista}\n\nSi deseas adquirir alguna pieza, indícame tu nombre completo y dirección para preparar tu orden de despacho.`;
    }

    // 4. Registrar consulta no catalogada en modo heurístico si parece una consulta real de repuesto
    if (texto.length >= 4 && !/^(gracias|ok|vale|listo|si|no|bueno|perfecto)$/.test(texto)) {
      const anioMatch = texto.match(/\b(19[7-9]\d|20[0-3]\d)\b/);
      try {
        await this.demandaService.registrarConsultaNoCatalogada({
          nombre_pieza: mensaje.trim().slice(0, 120),
          anio_vehiculo: anioMatch ? Number(anioMatch[1]) : null,
          texto_consulta_original: mensaje.trim(),
          conversacion_id: conv.id,
          cliente_id: conv.cliente_id || null,
          telefono: conv.telefono || null,
        });
      } catch (err: any) {
        this.logger.warn(`No se pudo registrar demanda heurística: ${err?.message}`);
      }

      const configDemanda = await this.configSistemaService.getConfiguracionDemanda();
      if (configDemanda.bot_permitir_encargos) {
        return `Actualmente no contamos con ese repuesto en nuestro stock 📦, pero hemos registrado tu solicitud para que nuestro departamento de compras la evalúe.\n\nSi deseas, también podemos verificar si se puede traer *por encargo*; escribe *"humano"* y un asesor comercial te atenderá.`;
      }
      return `Actualmente no contamos con ese repuesto en nuestro stock 📦, pero hemos registrado tu solicitud para que nuestro departamento de compras la analice.\n\nSi buscas otra pieza, indícame el nombre del repuesto y el vehículo (marca, modelo y año), o escribe *"humano"* para hablar con un asesor.`;
    }

    // 5. Default orientativo
    return `Gracias por contactar a *Tokugawa Spare Parts* 🇯🇵.\n\nPara consultar disponibilidad y precio, por favor indícame:\n1. Nombre del repuesto (ej: pastillas, amortiguador, filtro)\n2. Marca y modelo del vehículo (ej: Toyota Corolla 2012)\n\nTambién puedes escribir *"humano"* en cualquier momento para ser atendido por un asesor comercial.`;
  }

  // ==========================================================================
  // Métodos de Gestión y API para el Panel Frontend
  // ==========================================================================

  async listarConversaciones(filtros: {
    estado?: ConversationStatus;
    search?: string;
  }) {
    const qb = this.convRepository
      .createQueryBuilder('c')
      .leftJoinAndSelect('c.cliente', 'cl')
      .leftJoinAndSelect('c.orden', 'o')
      .orderBy('c.updated_at', 'DESC');

    if (filtros.estado) {
      qb.andWhere('c.estado = :estado', { estado: filtros.estado });
    }

    if (filtros.search) {
      qb.andWhere(
        '(c.telefono LIKE :s OR LOWER(cl.nombre) LIKE :s)',
        { s: `%${filtros.search.toLowerCase()}%` },
      );
    }

    const items = await qb.take(50).getMany();

    // Cargar último mensaje para cada conversación
    const results = await Promise.all(
      items.map(async (conv) => {
        const ultimo = await this.mensajeRepository.findOne({
          where: { conversacion_id: conv.id },
          order: { timestamp: 'DESC' },
        });

        return {
          ...conv,
          ultimo_mensaje: ultimo
            ? this.mapMensaje(ultimo)
            : null,
        };
      }),
    );

    return results;
  }

  async obtenerConversacion(id: string) {
    const conv = await this.convRepository.findOne({
      where: { id },
      withDeleted: true,
      relations: ['cliente', 'orden', 'orden.detalles', 'orden.detalles.sku'],
    });

    if (!conv) {
      throw new NotFoundException(`Conversación con ID ${id} no encontrada`);
    }

    const mensajes = await this.mensajeRepository.find({
      where: { conversacion_id: id },
      order: { timestamp: 'asc' },
    });

    return {
      ...conv,
      mensajes: mensajes.map((m) => this.mapMensaje(m)),
    };
  }

  /**
   * Un agente humano responde desde el panel al cliente por WhatsApp.
   * El mensaje ingresa a la cola outbox con estado 'pendiente' y se envía
   * de inmediato si WhatsApp está conectado, o al reconectar.
   */
  async enviarMensajeManual(
    conversacionId: string,
    contenido: string,
    usuarioId?: string,
  ) {
    const conv = await this.convRepository.findOne({
      where: { id: conversacionId },
    });

    if (!conv) {
      throw new NotFoundException(`Conversación con ID ${conversacionId} no encontrada`);
    }

    // Encolar mensaje con rol HUMANO en la cola outbox segura
    const nuevoMensaje = await this.encolarMensajeSalida(
      conversacionId,
      MessageRole.HUMANO,
      contenido,
    );

    return {
      id: nuevoMensaje.id,
      conversacion_id: nuevoMensaje.conversacion_id,
      rol: nuevoMensaje.rol,
      contenido: nuevoMensaje.contenido,
      timestamp: nuevoMensaje.timestamp.toISOString(),
      estado_envio: nuevoMensaje.estado_envio,
      id_whatsapp: nuevoMensaje.id_whatsapp,
    };
  }

  /**
   * Cambia el estado de la conversación (bot, humano, cerrada)
   */
  async cambiarEstado(conversacionId: string, nuevoEstado: ConversationStatus) {
    const conv = await this.convRepository.findOne({
      where: { id: conversacionId },
    });

    if (!conv) {
      throw new NotFoundException(`Conversación con ID ${conversacionId} no encontrada`);
    }

    conv.estado = nuevoEstado;
    await this.convRepository.save(conv);

    return {
      success: true,
      conversacion_id: conv.id,
      estado: conv.estado,
    };
  }
}
