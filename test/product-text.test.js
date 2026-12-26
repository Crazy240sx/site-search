import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseProduct, whyNotProduct } from '../src/product-text.js';

// Cut down from what Tavily Extract returned for B0F21B1DFW, B0CSJVJTBK and B09HGMLDTZ on 26 December 2026.
const BATTERY = `## Skip to
### Add to your order
## 3-Year Auto Accessories Protection Plan
### Sorry, there was a problem.
#### Image Unavailable
![VEVOR 48V 105Ah Golf Cart Lithium Battery Golf Cart Battery with 200A BMS | for Golf Carts](https://m.media-amazon.com/images/I/710.jpg)

# VEVOR 48V 105Ah Golf Cart Lithium Battery Golf Cart Battery with 200A BMS

# Delivery & Support
### Purchase options and add-ons
|  |  |
| --- | --- |
| Brand | VEVOR |
| Voltage | 51.2 volts\\_of\\_direct\\_current |
| Item Highlight | for Golf Carts, 4000+ Cycle   [See more](javascript:void(0)) |
# About this item
![](https://m.media-amazon.com/images/S/sash//vfyy.svg)
#### There is a newer model of this item:
## Products related to this item
| ASIN | B0F21B1DFW |
| Customer Reviews | [3.7  *3.7 out of 5 stars*](javascript:void(0))        [(31)](#averageCustomerReviewsAnchor)   3.7 out of 5 stars |`;
const CONTROLLER = `## Consider these available items
### Sorry, there was a problem.
# 500A 48V 0-5V DC Motor Controller P125M-5603
| Voltage | 48 volts |
# About this item
## Product description
### Part Number:
1205M-5601,1205M-5603
# Product information
| UPC | 787188219546 |`;
const SOLENOID = `### Sorry, there was a problem.
# X AUTOHAUX MZJ-400A Main Contactor Solenoid for Golf Cart 48 Volt 400A
##### Return this item for free
### Purchase options and add-ons
## Products related to this item
## Product description
Feature:
* Function: The contactor solenoid function is the actuating coil.
* Durable Material: It is made of metal and plastic.
## Product information
| Brand | X AUTOHAUX |`;

test('reads the real pages Tavily returns', () => {
  const battery = parseProduct(BATTERY);
  assert.equal(battery.title, 'VEVOR 48V 105Ah Golf Cart Lithium Battery Golf Cart Battery with 200A BMS');
  assert.equal(battery.price, null);
  assert.equal(battery.rating, '3.7 out of 5 stars (31 reviews)');
  assert.deepEqual(battery.specs, {
    Brand: 'VEVOR',
    Voltage: '51.2 volts_of_direct_current',
    'Item Highlight': 'for Golf Carts, 4000+ Cycle',
    ASIN: 'B0F21B1DFW',
  });
  assert.equal(battery.availability, undefined);

  const controller = parseProduct(CONTROLLER);
  assert.equal(controller.title, '500A 48V 0-5V DC Motor Controller P125M-5603');
  assert.match(controller.availability, /Probably unavailable/);
  assert.match(controller.description, /1205M-5601/);
  assert.equal(controller.specs.UPC, '787188219546');

  const solenoid = parseProduct(SOLENOID);
  assert.match(solenoid.title, /^X AUTOHAUX MZJ-400A/);
  assert.equal(solenoid.features.length, 2);
});

test('says when Amazon has no featured offer', () => {
  assert.match(parseProduct(`${CONTROLLER}\nPrice\nNo featured offers available`).availability, /^No featured offers/);
});

test('does not mistake other prices for the product price', () => {
  for (const line of ['$6.99/month', 'List Price: $79.99', 'Typical: $37.99', 'Get a $10 Gift Card', '$31.93 off coupon applied', 'FREE delivery on $35 of items', '2-Year Protection Plan\n$6.99', 'Up to $5,000 in claims', '$0.31 / Fl Oz']) {
    assert.equal(parseProduct(`# Some Product Name\n${line}\n# About this item\n- A feature here`).price, null, line);
  }
  assert.equal(parseProduct('# Some Product Name\n# About this item\n- A feature\n## Sponsored\n$21.99').price, null);
  assert.equal(parseProduct('$6.99\n# Some Product Name\nEUR 15.71').price, 'EUR 15.71');
  assert.equal(parseProduct('# Dock\nGet a $10 Gift Card\n$60.99 with 24 percent savings\nList Price: $79.99').price, '$60.99');
});

test('reads plain text, on many lines or one', () => {
  const lines = parseProduct('Menu\nSome Dock\n$60.99 FREE delivery Tuesday\nAbout this item\nSupports two monitors at 4K and 60Hz each.\n› See more product details\nAn unrelated line that is quite long too.', 'Some Dock');
  assert.equal(lines.price, '$60.99');
  assert.deepEqual(lines.features, ['Supports two monitors at 4K and 60Hz each.']);
  assert.equal(parseProduct('Menu Some Dock 4.2 out of 5 stars $60.99 with 24 percent savings About this item Good', 'Some Dock').price, '$60.99');
});

test('uses the known title when the page has no name of its own', () => {
  const product = parseProduct('# About this item\n- First feature\n## 4 stars and above\n## Some Sponsored Charger', 'Amazon.com: VEVOR Battery');
  assert.equal(product.title, 'VEVOR Battery');
  assert.deepEqual(product.features, ['First feature']);
});

test('keeps product names that start like a heading', () => {
  assert.equal(parseProduct('# Video Doorbell Pro').title, 'Video Doorbell Pro');
});

test('reports a page that names another ASIN', () => {
  assert.equal(parseProduct('# Some Product\n| ASIN | ‎B0OTHER001 |').page_asin, 'B0OTHER001');
});

test('recognises pages that are not products', () => {
  assert.match(whyNotProduct("Sorry, we just need to make sure you're not a robot."), /robot check/);
  assert.match(whyNotProduct('Click the button below to continue shopping'), /robot check/);
  assert.match(whyNotProduct('Page Not Found'), /does not exist/);
  assert.match(whyNotProduct(' '), /empty/);
  assert.equal(whyNotProduct('# Battery'), null);
});
