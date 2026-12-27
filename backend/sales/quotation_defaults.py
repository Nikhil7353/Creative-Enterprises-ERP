"""Letterhead defaults and standard terms, taken from Creative Enterprises' own quotation format."""

# One blank line between clauses; the first line of each clause is its heading.
STANDARD_TERMS = """ORDERS
All orders are subjected to acceptance by Creative Enterprises. Order acknowledgement copy or Proforma Quotation will be dispatched to the client either by mail/fax/post in recognition to the acceptance of order.

ORDER CANCELLATION
Purchase Order once placed can be cancelled/modified within 24 Hours from the receipt of the order. As the goods are mainly imported therefore order is processed within 24 Hours from the receipt of the order. Otherwise client will be liable to pay all the expenses incurred due to the cancellation of the order. (It can go up to 10 % of order value or more depending upon time for cancellation).

LIABILITY
Creative Enterprises (including Employees) are not liable for any direct, indirect, consequential damages, loss of business information, business interruption or any other loss or damages occurred from use or inability to use the product or system supplied by them.

FORCE MEASURE
The delivery period and price is calculated under prevailing condition. Any drastic change that may occur due to act of God, flood. Fire, storm, war, riot or change in Government policies, which is beyond the control of Creative Enterprises, will likely to reflect in the Delivery time and the Pricing Schedule. Creative Enterprises can even reject the order without assigning any reason whatsoever at any time under certain circumstances.

INTELLECTUAL PROPERTY RIGHTS
All rights (including without limitation proprietary rights, trademarks, copyrights, design rights, other intellectual property rights) are reserved by Creative Enterprises. The text, images, graphics, sound files, animation files, video files, on Creative Enterprises websites are all subject to copyright and other intellectual property protection. These cannot be copied for commercial use or distribution, nor may these objects be modified.

DISPUTE RESOLUTION
The terms and conditions are in accordance with and will be governed by laws of INDIA. The disputes will however be subject to the jurisdiction of the courts in PUNE, MAHARASHTRA, INDIA.

SECRECY AND CONFIDENTIALITY
Creative Enterprises will try not to divulge any confidential information provided by the client, which may come into possession by virtue of accomplishing the project work. Creative Enterprises and its employees will attempt to control and prevent against dissemination of secret and confidential information listed out by the client at the commencement of the project."""

# GST state codes, keyed by lower-case state name.
STATE_CODES = {
    "jammu and kashmir": "01", "himachal pradesh": "02", "punjab": "03", "chandigarh": "04", "uttarakhand": "05",
    "haryana": "06", "delhi": "07", "rajasthan": "08", "uttar pradesh": "09", "bihar": "10", "sikkim": "11",
    "arunachal pradesh": "12", "nagaland": "13", "manipur": "14", "mizoram": "15", "tripura": "16", "meghalaya": "17",
    "assam": "18", "west bengal": "19", "jharkhand": "20", "odisha": "21", "chhattisgarh": "22", "madhya pradesh": "23",
    "gujarat": "24", "dadra and nagar haveli and daman and diu": "26", "maharashtra": "27", "karnataka": "29", "goa": "30",
    "lakshadweep": "31", "kerala": "32", "tamil nadu": "33", "puducherry": "34", "andaman and nicobar islands": "35",
    "telangana": "36", "andhra pradesh": "37", "ladakh": "38",
}


def state_code(state: str, gstin: str = "") -> str:
    """A GSTIN starts with the state code; fall back to the state's name."""
    gstin = (gstin or "").strip()
    if len(gstin) == 15 and gstin[:2].isdigit():
        return gstin[:2]
    return STATE_CODES.get((state or "").strip().lower().replace("&", "and"), "")
