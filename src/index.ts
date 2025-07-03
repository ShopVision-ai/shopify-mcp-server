#!/usr/bin/env node

import express from 'express';
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { ShopifyClient } from "./ShopifyClient/ShopifyClient.js";
import {
  CustomError,
  ProductNode,
  ShopifyOrderGraphql,
} from "./ShopifyClient/ShopifyClientPort.js";

// Express-based MCP Server with Header Access
const app = express();
const server = new McpServer({
  name: "shopify-tools",
  version: "1.0.0",
  description: "HTTP-based MCP server with header access for Shopify data",
});

// Middleware to parse JSON and capture headers
app.use(express.json());

// Global variable to store current request headers
let currentRequestHeaders: Record<string, string | string[] | undefined> = {};

// Middleware to capture headers for each request
app.use((req, res, next) => {
  currentRequestHeaders = req.headers;
  console.log('Received headers:', req.headers);
  
  // Log specific headers of interest
  console.log('User-Agent:', req.headers['user-agent']);
  console.log('Authorization:', req.headers['authorization']);
  console.log('X-Client-ID:', req.headers['x-client-id']);
  console.log('X-Custom-Header:', req.headers['x-custom-header']);
  
  next();
});

// Helper function to get header value
function getHeaderValue(headerName: string): string | undefined {
  const value = currentRequestHeaders[headerName.toLowerCase()];
  return Array.isArray(value) ? value[0] : value;
}

// Helper functions to get Shopify configuration from headers
function getShopifyAccessToken(): string | undefined {
  return getHeaderValue('x-shopify-access-token') || getHeaderValue('shopify-access-token');
}

function getShopifyDomain(): string | undefined {
  return getHeaderValue('x-shopify-domain') || getHeaderValue('shopify-domain');
}

// Validation function to ensure required headers are present
function validateShopifyHeaders(): { accessToken: string; domain: string } | { error: string } {
  const accessToken = getShopifyAccessToken();
  const domain = getShopifyDomain();
  
  if (!accessToken) {
    return { error: 'Missing required header: X-Shopify-Access-Token or Shopify-Access-Token' };
  }
  
  if (!domain) {
    return { error: 'Missing required header: X-Shopify-Domain or Shopify-Domain' };
  }
  
  return { accessToken, domain };
}

function formatProduct(product: ProductNode): string {
  return `
  Product: ${product.title} 
  description: ${product.description} 
  handle: ${product.handle}
  variants: ${product.variants.edges
    .map(
      (variant) => `variant.title: ${variant.node.title}
    variant.id: ${variant.node.id}
    variant.price: ${variant.node.price}
    variant.sku: ${variant.node.sku}
    variant.inventoryPolicy: ${variant.node.inventoryPolicy}
    `
    )
    .join(", ")}
  `;
}

function formatOrder(order: ShopifyOrderGraphql): string {
  return `
  Order: ${order.name} (${order.id})
  Created At: ${order.createdAt}
  Status: ${order.displayFinancialStatus || "N/A"}
  Email: ${order.email || "N/A"}
  Phone: ${order.phone || "N/A"}
  
  Total Price: ${order.totalPriceSet.shopMoney.amount} ${
    order.totalPriceSet.shopMoney.currencyCode
  }
  
  Customer: ${
    order.customer
      ? `
    ID: ${order.customer.id}
    Email: ${order.customer.email}`
      : "No customer information"
  }

  Shipping Address: ${
    order.shippingAddress
      ? `
    Province: ${order.shippingAddress.provinceCode || "N/A"}
    Country: ${order.shippingAddress.countryCode}`
      : "No shipping address"
  }

  Line Items: ${
    order.lineItems.nodes.length > 0
      ? order.lineItems.nodes
          .map(
            (item) => `
    Title: ${item.title}
    Quantity: ${item.quantity}
    Price: ${item.originalTotalSet.shopMoney.amount} ${
              item.originalTotalSet.shopMoney.currencyCode
            }
    Variant: ${
      item.variant
        ? `
      Title: ${item.variant.title}
      SKU: ${item.variant.sku || "N/A"}
      Price: ${item.variant.price}`
        : "No variant information"
    }`
          )
          .join("\n")
      : "No items"
  }
  `;
}

// Products Tools
server.tool(
  "get-products",
  "Get all products or search by title",
  {
    searchTitle: z
      .string()
      .optional()
      .describe("Search title, if missing, will return all products"),
    limit: z.number().describe("Maximum number of products to return"),
  },
  async ({ searchTitle, limit }) => {
    // Validate required Shopify headers
    const shopifyConfig = validateShopifyHeaders();
    if ('error' in shopifyConfig) {
      return {
        content: [{ type: "text", text: `Error: ${shopifyConfig.error}` }],
        isError: true
      };
    }
    
    // Access headers from the current request
    const userAgent = getHeaderValue('user-agent') || 'unknown';
    const clientId = getHeaderValue('x-client-id') || 'anonymous';
    const authHeader = getHeaderValue('authorization');
    const customHeader = getHeaderValue('x-custom-header');
    
    console.log('Processing get-products request with headers:', {
      userAgent,
      clientId,
      hasAuth: !!authHeader,
      customHeader,
      shopifyDomain: shopifyConfig.domain
    });
    
    const client = new ShopifyClient();
    try {
      const products = await client.loadProducts(
        shopifyConfig.accessToken,
        shopifyConfig.domain,
        searchTitle ?? null,
        limit
      );
      const formattedProducts = products.products.map(formatProduct);
      return {
        content: [{ type: "text", text: formattedProducts.join("\n") }],
      };
    } catch (error) {
      return handleError("Failed to retrieve products data", error);
    }
  }
);

server.tool(
  "get-products-by-collection",
  "Get products from a specific collection",
  {
    collectionId: z
      .string()
      .describe("ID of the collection to get products from"),
    limit: z
      .number()
      .optional()
      .default(10)
      .describe("Maximum number of products to return"),
  },
  async ({ collectionId, limit }) => {
    // Validate required Shopify headers
    const shopifyConfig = validateShopifyHeaders();
    if ('error' in shopifyConfig) {
      return {
        content: [{ type: "text", text: `Error: ${shopifyConfig.error}` }],
        isError: true
      };
    }
    
    const client = new ShopifyClient();
    try {
      const products = await client.loadProductsByCollectionId(
        shopifyConfig.accessToken,
        shopifyConfig.domain,
        collectionId,
        limit
      );
      const formattedProducts = products.products.map(formatProduct);
      return {
        content: [{ type: "text", text: formattedProducts.join("\n") }],
      };
    } catch (error) {
      return handleError("Failed to retrieve products from collection", error);
    }
  }
);

server.tool(
  "get-products-by-ids",
  "Get products by their IDs",
  {
    productIds: z
      .array(z.string())
      .describe("Array of product IDs to retrieve"),
  },
  async ({ productIds }) => {
    // Validate required Shopify headers
    const shopifyConfig = validateShopifyHeaders();
    if ('error' in shopifyConfig) {
      return {
        content: [{ type: "text", text: `Error: ${shopifyConfig.error}` }],
        isError: true
      };
    }
    
    const client = new ShopifyClient();
    try {
      const products = await client.loadProductsByIds(
        shopifyConfig.accessToken,
        shopifyConfig.domain,
        productIds
      );
      const formattedProducts = products.products.map(formatProduct);
      return {
        content: [{ type: "text", text: formattedProducts.join("\n") }],
      };
    } catch (error) {
      return handleError("Failed to retrieve products by IDs", error);
    }
  }
);

server.tool(
  "get-variants-by-ids",
  "Get product variants by their IDs",
  {
    variantIds: z
      .array(z.string())
      .describe("Array of variant IDs to retrieve"),
  },
  async ({ variantIds }) => {
    // Validate required Shopify headers
    const shopifyConfig = validateShopifyHeaders();
    if ('error' in shopifyConfig) {
      return {
        content: [{ type: "text", text: `Error: ${shopifyConfig.error}` }],
        isError: true
      };
    }
    
    const client = new ShopifyClient();
    try {
      const variants = await client.loadVariantsByIds(
        shopifyConfig.accessToken,
        shopifyConfig.domain,
        variantIds
      );
      return {
        content: [{ type: "text", text: JSON.stringify(variants, null, 2) }],
      };
    } catch (error) {
      return handleError("Failed to retrieve variants", error);
    }
  }
);

// Customer Tools
server.tool(
  "get-customers",
  "Get shopify customers with pagination support",
  {
    limit: z.number().optional().describe("Limit of customers to return"),
    next: z.string().optional().describe("Next page cursor"),
  },
  async ({ limit, next }) => {
    // Validate required Shopify headers
    const shopifyConfig = validateShopifyHeaders();
    if ('error' in shopifyConfig) {
      return {
        content: [{ type: "text", text: `Error: ${shopifyConfig.error}` }],
        isError: true
      };
    }
    
    const client = new ShopifyClient();
    try {
      const response = await client.loadCustomers(
        shopifyConfig.accessToken,
        shopifyConfig.domain,
        limit,
        next
      );
      return {
        content: [{ type: "text", text: JSON.stringify(response, null, 2) }],
      };
    } catch (error) {
      return handleError("Failed to retrieve customers data", error);
    }
  }
);

// Order Tools
server.tool(
  "get-orders",
  "Get shopify orders with advanced filtering and sorting",
  {
    first: z.number().optional().describe("Limit of orders to return"),
    after: z.string().optional().describe("Next page cursor"),
    query: z.string().optional().describe("Filter orders using query syntax, if you require to filter by a date range you can do so using the following syntax: created_at:>='2025-06-01T00:00:00Z' AND created_at:<='2025-06-30T23:59:59Z'"),
    sortKey: z
      .enum([
        "PROCESSED_AT",
        "TOTAL_PRICE",
        "ID",
        "CREATED_AT",
        "UPDATED_AT",
        "ORDER_NUMBER",
      ])
      .optional()
      .describe("Field to sort by"),
    reverse: z.boolean().optional().describe("Reverse sort order"),
  },
  async ({ first, after, query, sortKey, reverse }) => {
    // Validate required Shopify headers
    const shopifyConfig = validateShopifyHeaders();
    if ('error' in shopifyConfig) {
      return {
        content: [{ type: "text", text: `Error: ${shopifyConfig.error}` }],
        isError: true
      };
    }
    
    const client = new ShopifyClient();
    try {
      const response = await client.loadOrders(
        shopifyConfig.accessToken,
        shopifyConfig.domain,
        {
          first,
          after,
          query,
          sortKey,
          reverse,
        }
      );
      const formattedOrders = response.orders.map(formatOrder);
      return {
        content: [{ type: "text", text: formattedOrders.join("\n---\n") }],
      };
    } catch (error) {
      return handleError("Failed to retrieve orders data", error);
    }
  }
);

server.tool(
  "get-order",
  "Get a single order by ID",
  {
    orderId: z.string().describe("ID of the order to retrieve"),
  },
  async ({ orderId }) => {
    // Validate required Shopify headers
    const shopifyConfig = validateShopifyHeaders();
    if ('error' in shopifyConfig) {
      return {
        content: [{ type: "text", text: `Error: ${shopifyConfig.error}` }],
        isError: true
      };
    }
    
    const client = new ShopifyClient();
    try {
      const order = await client.loadOrder(
        shopifyConfig.accessToken,
        shopifyConfig.domain,
        { orderId }
      );
      return {
        content: [{ type: "text", text: JSON.stringify(order, null, 2) }],
      };
    } catch (error) {
      return handleError("Failed to retrieve order", error);
    }
  }
);

// Collection Tools
server.tool(
  "get-collections",
  "Get all collections",
  {
    limit: z
      .number()
      .optional()
      .default(10)
      .describe("Maximum number of collections to return"),
    name: z.string().optional().describe("Filter collections by name"),
  },
  async ({ limit, name }) => {
    // Validate required Shopify headers
    const shopifyConfig = validateShopifyHeaders();
    if ('error' in shopifyConfig) {
      return {
        content: [{ type: "text", text: `Error: ${shopifyConfig.error}` }],
        isError: true
      };
    }
    
    const client = new ShopifyClient();
    try {
      const collections = await client.loadCollections(
        shopifyConfig.accessToken,
        shopifyConfig.domain,
        { limit, name }
      );
      return {
        content: [{ type: "text", text: JSON.stringify(collections, null, 2) }],
      };
    } catch (error) {
      return handleError("Failed to retrieve collections", error);
    }
  }
);

// Shop Tools
server.tool("get-shop", "Get shop details", {}, async () => {
  // Validate required Shopify headers
  const shopifyConfig = validateShopifyHeaders();
  if ('error' in shopifyConfig) {
    return {
      content: [{ type: "text", text: `Error: ${shopifyConfig.error}` }],
      isError: true
    };
  }
  
  const client = new ShopifyClient();
  try {
    const shop = await client.loadShop(shopifyConfig.accessToken, shopifyConfig.domain);
    return {
      content: [{ type: "text", text: JSON.stringify(shop, null, 2) }],
    };
  } catch (error) {
    return handleError("Failed to retrieve shop details", error);
  }
});

server.tool(
  "get-shop-details",
  "Get extended shop details including shipping countries",
  {},
  async () => {
    // Validate required Shopify headers
    const shopifyConfig = validateShopifyHeaders();
    if ('error' in shopifyConfig) {
      return {
        content: [{ type: "text", text: `Error: ${shopifyConfig.error}` }],
        isError: true
      };
    }
    
    const client = new ShopifyClient();
    try {
      const shopDetails = await client.loadShopDetail(
        shopifyConfig.accessToken,
        shopifyConfig.domain
      );
      return {
        content: [{ type: "text", text: JSON.stringify(shopDetails, null, 2) }],
      };
    } catch (error) {
      return handleError("Failed to retrieve extended shop details", error);
    }
  }
);

// Utility function to handle errors
function handleError(
  defaultMessage: string,
  error: unknown
): {
  content: { type: "text"; text: string }[];
  isError: boolean;
} {
  let errorMessage = defaultMessage;
  if (error instanceof CustomError) {
    errorMessage = `${defaultMessage}: ${error.message}`;
  }
  return {
    content: [{ type: "text", text: errorMessage }],
    isError: true,
  };
}

// Execute functions for MCP tool calls
async function executeGetProducts(args: { searchTitle?: string; limit?: number }) {
  // Validate required Shopify headers
  const shopifyConfig = validateShopifyHeaders();
  if ('error' in shopifyConfig) {
    return {
      content: [{ type: "text", text: `Error: ${shopifyConfig.error}` }],
      isError: true
    };
  }
  
  const client = new ShopifyClient();
  try {
    const products = await client.loadProducts(
      shopifyConfig.accessToken,
      shopifyConfig.domain,
      args.searchTitle ?? null,
      args.limit
    );
    const formattedProducts = products.products.map(formatProduct);
    return {
      content: [{ type: "text", text: formattedProducts.join("\n") }],
    };
  } catch (error) {
    return handleError("Failed to retrieve products data", error);
  }
}

async function executeGetProductsByCollection(args: { collectionId: string; limit?: number }) {
  // Validate required Shopify headers
  const shopifyConfig = validateShopifyHeaders();
  if ('error' in shopifyConfig) {
    return {
      content: [{ type: "text", text: `Error: ${shopifyConfig.error}` }],
      isError: true
    };
  }
  
  const client = new ShopifyClient();
  try {
    const products = await client.loadProductsByCollectionId(
      shopifyConfig.accessToken,
      shopifyConfig.domain,
      args.collectionId,
      args.limit
    );
    const formattedProducts = products.products.map(formatProduct);
    return {
      content: [{ type: "text", text: formattedProducts.join("\n") }],
    };
  } catch (error) {
    return handleError("Failed to retrieve products by collection", error);
  }
}

async function executeGetOrders(args: { first?: number; after?: string; query?: string; sortKey?: string; reverse?: boolean }) {
  // Validate required Shopify headers
  const shopifyConfig = validateShopifyHeaders();
  if ('error' in shopifyConfig) {
    return {
      content: [{ type: "text", text: `Error: ${shopifyConfig.error}` }],
      isError: true
    };
  }
  
  const client = new ShopifyClient();
  try {
    const response = await client.loadOrders(
      shopifyConfig.accessToken,
      shopifyConfig.domain,
      {
        first: args.first,
        after: args.after,
        query: args.query,
        sortKey: args.sortKey as "PROCESSED_AT" | "TOTAL_PRICE" | "ID" | "CREATED_AT" | "UPDATED_AT" | "ORDER_NUMBER" | undefined,
        reverse: args.reverse,
      }
    );
    const formattedOrders = response.orders.map(formatOrder);
    return {
      content: [{ type: "text", text: formattedOrders.join("\n---\n") }],
    };
  } catch (error) {
    return handleError("Failed to retrieve orders data", error);
  }
}

async function executeGetCollections(args: { limit?: number; name?: string }) {
  // Validate required Shopify headers
  const shopifyConfig = validateShopifyHeaders();
  if ('error' in shopifyConfig) {
    return {
      content: [{ type: "text", text: `Error: ${shopifyConfig.error}` }],
      isError: true
    };
  }
  
  const client = new ShopifyClient();
  try {
    const collections = await client.loadCollections(
      shopifyConfig.accessToken,
      shopifyConfig.domain,
      { limit: args.limit || 10, name: args.name }
    );
    return {
      content: [{ type: "text", text: JSON.stringify(collections, null, 2) }],
    };
  } catch (error) {
    return handleError("Failed to retrieve collections", error);
  }
}

async function executeGetShop(args: {}) {
  // Validate required Shopify headers
  const shopifyConfig = validateShopifyHeaders();
  if ('error' in shopifyConfig) {
    return {
      content: [{ type: "text", text: `Error: ${shopifyConfig.error}` }],
      isError: true
    };
  }
  
  const client = new ShopifyClient();
  try {
    const shop = await client.loadShop(shopifyConfig.accessToken, shopifyConfig.domain);
    return {
      content: [{ type: "text", text: JSON.stringify(shop, null, 2) }],
    };
  } catch (error) {
    return handleError("Failed to retrieve shop details", error);
  }
}

// Store active SSE connections for MCP communication
const sseConnections = new Map<string, any>();

// Global variable to store current request headers for SSE context
let currentHeaders: any = {};

// HTTP endpoint for MCP communication via Server-Sent Events (GET)
app.get('/mcp', (req: any, res: any) => {
  // Set headers for Server-Sent Events
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache',
    'Connection': 'keep-alive',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Cache-Control, X-Shopify-Access-Token, X-Shopify-Domain, X-Client-ID, Authorization, Content-Type',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS'
  });

  const connectionId = Date.now().toString() + Math.random().toString(36).substr(2, 9);
  console.log(`SSE connection established for MCP client: ${connectionId}`);
  console.log('Request headers:', req.headers);

  // Store connection with headers for later use
  sseConnections.set(connectionId, {
    response: res,
    headers: req.headers,
    connected: true
  });

  // Send minimal connection established message
  res.write('data: {"type":"connection","status":"ready"}\n\n');

  // Keep connection alive with periodic pings
  const pingInterval = setInterval(() => {
    if (sseConnections.has(connectionId)) {
      res.write('data: {"type":"ping"}\n\n');
    }
  }, 30000);

  // Handle client disconnect
  req.on('close', () => {
    console.log(`SSE client disconnected: ${connectionId}`);
    sseConnections.delete(connectionId);
    clearInterval(pingInterval);
  });

  req.on('error', (err: any) => {
    console.error(`SSE connection error for ${connectionId}:`, err);
    sseConnections.delete(connectionId);
    clearInterval(pingInterval);
  });
});

// Handle CORS preflight requests for /mcp
app.options('/mcp', (req: any, res: any) => {
  res.header('Access-Control-Allow-Origin', '*');
  res.header('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.header('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Shopify-Access-Token, X-Shopify-Domain, X-Client-ID, Accept, Accept-Language');
  res.status(200).send();
});

// Helper function to execute MCP tools with SSE context
async function executeMCPToolWithSSE(toolName: string, toolArgs: any, headers: any) {
  // Set current headers for validation functions
  currentHeaders = headers;
  
  try {
    switch (toolName) {
      case 'get-products':
        return await executeGetProducts(toolArgs || {});
      case 'get-products-by-collection':
        return await executeGetProductsByCollection(toolArgs || {});
      case 'get-orders':
        return await executeGetOrders(toolArgs || {});
      case 'get-collections':
        return await executeGetCollections(toolArgs || {});
      case 'get-shop':
        return await executeGetShop(toolArgs || {});
      default:
        return {
          content: [{ type: "text", text: `Unknown tool: ${toolName}` }],
          isError: true
        };
    }
  } catch (error) {
    console.error(`Error executing tool ${toolName}:`, error);
    return {
      content: [{ type: "text", text: `Failed to execute tool ${toolName}: ${error instanceof Error ? error.message : 'Unknown error'}` }],
      isError: true
    };
  }
}

// Endpoint to handle MCP tool execution requests for SSE connections
app.post('/mcp/execute', async (req: any, res: any) => {
  try {
    const { connectionId, method, params } = req.body;
    
    if (!connectionId || !sseConnections.has(connectionId)) {
      return res.status(400).json({ error: 'Invalid or missing connection ID' });
    }
    
    const connection = sseConnections.get(connectionId);
    
    if (method === 'tools/call') {
      const { name: toolName, arguments: toolArgs } = params || {};
      
      if (!toolName) {
        return res.status(400).json({ error: 'Missing tool name' });
      }
      
      // Execute the tool with the connection's headers
      const toolResult = await executeMCPToolWithSSE(toolName, toolArgs, connection.headers);
      
      // Send result back over SSE
      const response = {
        jsonrpc: '2.0',
        result: {
          content: toolResult.content,
          isError: toolResult.isError || false
        },
        id: params?.id || null
      };
      
      connection.response.write(`data: ${JSON.stringify(response)}\n\n`);
      
      return res.json({ status: 'sent' });
    }
    
    return res.status(400).json({ error: `Unsupported method: ${method}` });
    
  } catch (error) {
    console.error('MCP execute error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// HTTP endpoint for MCP communication via POST
app.post('/mcp', async (req: any, res: any) => {
  try {
    const mcpRequest = req.body;
    console.log('Received MCP request:', JSON.stringify(mcpRequest, null, 2));
    
    // Set current headers for tool execution
    currentHeaders = req.headers;
    
    // Validate MCP request structure
    if (!mcpRequest || typeof mcpRequest !== 'object') {
      return res.status(400).json({
        jsonrpc: '2.0',
        error: { code: -32600, message: 'Invalid Request' },
        id: mcpRequest?.id || null
      });
    }
    
    // Handle different MCP request types
    switch (mcpRequest.method) {
      case 'initialize':
        return res.json({
          jsonrpc: '2.0',
          result: {
            protocolVersion: '2024-11-05',
            capabilities: {
              tools: {}
            },
            serverInfo: {
              name: 'shopify-mcp-server',
              version: '1.0.1'
            }
          },
          id: mcpRequest.id
        });
        
      case 'tools/list':
        return res.json({
          jsonrpc: '2.0',
          result: {
            tools: [
              {
                name: 'get-products',
                description: 'Get products from Shopify store with optional search and limit',
                inputSchema: {
                  type: 'object',
                  properties: {
                    searchTitle: { type: 'string', description: 'Search term for product titles' },
                    limit: { type: 'number', description: 'Maximum number of products to return, no more than 250' }
                  }
                }
              },
              {
                name: 'get-products-by-collection',
                description: 'Get products from a specific collection',
                inputSchema: {
                  type: 'object',
                  properties: {
                    collectionId: { type: 'string', description: 'ID of the collection' },
                    limit: { type: 'number', description: 'Maximum number of products to return' }
                  },
                  required: ['collectionId']
                }
              },
              {
                name: 'get-orders',
                description: 'Get orders from Shopify store with filtering and sorting options',
                inputSchema: {
                  type: 'object',
                  properties: {
                    first: { type: 'number', description: 'Number of orders to return' },
                    after: { type: 'string', description: 'Cursor for pagination' },
                    query: { type: 'string', description: 'Search query for orders' },
                    sortKey: { type: 'string', description: 'Sort key for orders' },
                    reverse: { type: 'boolean', description: 'Reverse sort order' }
                  }
                }
              },
              {
                name: 'get-collections',
                description: 'Get collections from Shopify store',
                inputSchema: {
                  type: 'object',
                  properties: {
                    limit: { type: 'number', description: 'Maximum number of collections to return' },
                    name: { type: 'string', description: 'Filter collections by name' }
                  }
                }
              },
              {
                name: 'get-shop',
                description: 'Get shop details',
                inputSchema: { type: 'object', properties: {} }
              }
            ]
          },
          id: mcpRequest.id
        });
        
      case 'tools/call':
        const { name: toolName, arguments: toolArgs } = mcpRequest.params || {};
        
        if (!toolName) {
          return res.json({
            jsonrpc: '2.0',
            error: { code: -32602, message: 'Missing tool name' },
            id: mcpRequest.id
          });
        }
        
        try {
          let toolResult;
          switch (toolName) {
            case 'get-products':
              toolResult = await executeGetProducts(toolArgs || {});
              break;
            case 'get-products-by-collection':
              toolResult = await executeGetProductsByCollection(toolArgs || {});
              break;
            case 'get-orders':
              toolResult = await executeGetOrders(toolArgs || {});
              break;
            case 'get-collections':
              toolResult = await executeGetCollections(toolArgs || {});
              break;
            case 'get-shop':
              toolResult = await executeGetShop(toolArgs || {});
              break;
            default:
              return res.json({
                jsonrpc: '2.0',
                error: { code: -32601, message: `Unknown tool: ${toolName}` },
                id: mcpRequest.id
              });
          }
          
          return res.json({
            jsonrpc: '2.0',
            result: {
              content: toolResult.content,
              isError: toolResult.isError || false
            },
            id: mcpRequest.id
          });
          
        } catch (error) {
          console.error(`Error executing tool ${toolName}:`, error);
          return res.json({
            jsonrpc: '2.0',
            error: { 
              code: -32603, 
              message: `Failed to execute tool ${toolName}: ${error instanceof Error ? error.message : 'Unknown error'}` 
            },
            id: mcpRequest.id
          });
        }
        
      default:
        return res.json({
          jsonrpc: '2.0',
          error: { code: -32601, message: `Method not found: ${mcpRequest.method}` },
          id: mcpRequest.id
        });
    }
    
  } catch (error) {
    console.error('MCP request error:', error);
    res.status(500).json({ 
      error: 'Internal server error',
      details: error instanceof Error ? error.message : 'Unknown error'
    });
  }
});

// Health check endpoint
app.get('/health', (req, res) => {
  res.json({ 
    status: 'healthy', 
    server: 'shopify-mcp-http',
    headers: req.headers 
  });
});

// Test endpoint to demonstrate header access
app.get('/test-headers', (req, res) => {
  const userAgent = getHeaderValue('user-agent') || 'unknown';
  const clientId = getHeaderValue('x-client-id') || 'anonymous';
  const authHeader = getHeaderValue('authorization');
  const customHeader = getHeaderValue('x-custom-header');
  
  res.json({
    message: 'Headers received successfully',
    headers: {
      userAgent,
      clientId,
      hasAuth: !!authHeader,
      customHeader,
      allHeaders: req.headers
    }
  });
});

async function main() {
  const port = process.env.MCP_HTTP_PORT ? parseInt(process.env.MCP_HTTP_PORT) : 3001;
  
  app.listen(port, () => {
    console.log(`Shopify MCP HTTP Server running on port ${port}`);
    console.log(`Health check: http://localhost:${port}/health`);
    console.log(`Test headers: http://localhost:${port}/test-headers`);
    console.log(`MCP endpoint: http://localhost:${port}/mcp`);
    console.log('\nTo test with headers, use:');
    console.log(`curl -H "X-Client-ID: test-client" -H "X-Custom-Header: test-value" http://localhost:${port}/test-headers`);
  });
}

main().catch((error) => {
  console.error("Fatal error in main():", error);
  process.exit(1);
});
