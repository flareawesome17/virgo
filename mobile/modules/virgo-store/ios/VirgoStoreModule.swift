import ExpoModulesCore
import StoreKit
import UIKit

/// Virgo's plans as App Store subscriptions, through StoreKit 2.
///
/// Deliberately thin. It never decides that anybody has paid: every
/// transaction goes to JavaScript as the JWS Apple signed, JavaScript sends it
/// to the server, and the server checks Apple's signature before it grants
/// anything. A transaction is finished only after the server has it, so one
/// that could not be sent — no signal, the app killed — comes back from
/// `unfinished` on the next launch and is sent then.
public class VirgoStoreModule: Module {
  private var updates: Task<Void, Never>?

  public func definition() -> ModuleDefinition {
    Name("VirgoStore")

    /// A transaction that arrived on its own: a renewal, an Ask to Buy
    /// approval, a purchase made on another device, a refund.
    Events("transaction")

    OnStartObserving {
      self.updates?.cancel()
      self.updates = Task.detached { [weak self] in
        for await result in Transaction.updates {
          self?.sendEvent("transaction", VirgoStoreModule.describe(result))
        }
      }
    }

    OnStopObserving {
      self.updates?.cancel()
      self.updates = nil
    }

    /// False when purchases are switched off on this device (Screen Time).
    Function("canMakePayments") { () -> Bool in
      AppStore.canMakePayments
    }

    /// The products the App Store will sell here, priced in the person's own
    /// storefront. Ids it does not know are simply missing from the answer.
    AsyncFunction("products") { (ids: [String]) async throws -> [[String: Any]] in
      let products = try await Product.products(for: ids)
      return products.map { product in
        var item: [String: Any] = [
          "id": product.id,
          "displayName": product.displayName,
          "description": product.description,
          "displayPrice": product.displayPrice,
          "price": NSDecimalNumber(decimal: product.price).doubleValue,
          "currency": product.priceFormatStyle.currencyCode,
        ]
        if let period = product.subscription?.subscriptionPeriod {
          item["periodUnit"] = VirgoStoreModule.unitName(period.unit)
          item["periodValue"] = period.value
        }
        return item
      }
    }

    /// Buys a product for the signed-in account. `accountToken` is the Virgo
    /// account's id: Apple signs it into the transaction, which is how the
    /// server knows whose purchase it is.
    AsyncFunction("purchase") { (id: String, accountToken: String) async throws -> [String: Any] in
      guard let product = try await Product.products(for: [id]).first else {
        throw StoreException("The App Store did not return this plan. Try again in a moment.")
      }
      var options: Set<Product.PurchaseOption> = []
      if let token = UUID(uuidString: accountToken) {
        options.insert(.appAccountToken(token))
      }

      switch try await product.purchase(options: options) {
      case .success(let result):
        var described = VirgoStoreModule.describe(result)
        described["status"] = "purchased"
        return described
      case .pending:
        // Ask to Buy, or a payment that needs the bank. The transaction comes
        // through `updates` if it is approved.
        return ["status": "pending"]
      case .userCancelled:
        return ["status": "cancelled"]
      @unknown default:
        return ["status": "cancelled"]
      }
    }

    /// Marks a transaction done, once the server has it.
    AsyncFunction("finish") { (transactionId: String) async -> Bool in
      for await result in Transaction.unfinished {
        let transaction = VirgoStoreModule.payload(result)
        if String(transaction.id) == transactionId {
          await transaction.finish()
          return true
        }
      }
      return false
    }

    /// Transactions not yet finished: ones the server never received.
    AsyncFunction("unfinished") { () async -> [[String: Any]] in
      var found: [[String: Any]] = []
      for await result in Transaction.unfinished {
        found.append(VirgoStoreModule.describe(result))
      }
      return found
    }

    /// The newest transaction of every subscription this Apple ID is
    /// entitled to now, for the server to compare with what it holds.
    AsyncFunction("currentEntitlements") { () async -> [[String: Any]] in
      var found: [[String: Any]] = []
      for await result in Transaction.currentEntitlements {
        found.append(VirgoStoreModule.describe(result))
      }
      return found
    }

    /// Restore Purchases: asks the App Store to bring this device up to date.
    /// Shows Apple's sign-in if it needs one, so only on a tap.
    AsyncFunction("sync") { () async throws in
      try await AppStore.sync()
    }

    /// Apple's own sheet for changing or cancelling a subscription. False
    /// when there is no window to show it in.
    AsyncFunction("showManageSubscriptions") { () async throws -> Bool in
      try await VirgoStoreModule.showManage()
    }
  }

  private static func describe(_ result: VerificationResult<Transaction>) -> [String: Any] {
    let transaction = payload(result)
    return [
      "jws": result.jwsRepresentation,
      "transactionId": String(transaction.id),
      "productId": transaction.productID,
    ]
  }

  /// The transaction either way. An unverified one is still sent: the server
  /// checks Apple's signature itself and refuses it there.
  private static func payload(_ result: VerificationResult<Transaction>) -> Transaction {
    switch result {
    case .verified(let transaction): return transaction
    case .unverified(let transaction, _): return transaction
    }
  }

  private static func unitName(_ unit: Product.SubscriptionPeriod.Unit) -> String {
    switch unit {
    case .day: return "day"
    case .week: return "week"
    case .month: return "month"
    case .year: return "year"
    @unknown default: return "month"
    }
  }

  @MainActor
  private static func showManage() async throws -> Bool {
    let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
    guard let scene = scenes.first(where: { $0.activationState == .foregroundActive }) ?? scenes.first else {
      return false
    }
    try await AppStore.showManageSubscriptions(in: scene)
    return true
  }
}

/// An error JavaScript receives with this message.
internal final class StoreException: GenericException<String> {
  override var reason: String {
    param
  }
}
